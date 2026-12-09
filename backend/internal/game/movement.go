package game

import (
	"errors"
	"fmt"
)

func (t *turn) rollAction(p *Player, action string) error {
	switch action {
	case "PAY_DETENTION_BAIL":
		if !p.InDetention || p.Cash < t.Ruleset.DetentionBail {
			return errors.New("cannot pay detention bail")
		}
		p.Cash -= t.Ruleset.DetentionBail
		t.release(p, "paid bail")
		return nil
	case "USE_DETENTION_CARD":
		if !p.InDetention || len(p.GetOutOfDetentionCards) == 0 {
			return errors.New("no detention release pass available")
		}
		t.returnPass(p.GetOutOfDetentionCards[0])
		p.GetOutOfDetentionCards = p.GetOutOfDetentionCards[1:]
		t.release(p, "used a release pass")
		return nil
	}

	dice := t.dice()
	t.LastDice = &dice
	p.Stats.TurnsTaken++
	ev := t.record("DICE_ROLLED", p, fmt.Sprintf("%s rolled %d + %d = %d.", p.Name, dice.Die1, dice.Die2, dice.Total))
	ev.Meta = map[string]any{"die1": dice.Die1, "die2": dice.Die2, "total": dice.Total, "isDoubles": dice.IsDoubles}
	if p.InDetention {
		t.CanRollAgain = false
		if dice.IsDoubles {
			t.release(p, "rolled doubles")
		} else {
			p.DetentionTurns++
			if p.DetentionTurns < t.Ruleset.MaxDetentionTurns {
				t.Phase = EndTurn
				return nil
			}
			t.release(p, "served the maximum detention turns")
			if p.Cash < t.Ruleset.DetentionBail {
				t.charge(p, Debt{"bank", t.Ruleset.DetentionBail, "Detention bail"}, EndTurn, nil)
				if t.PendingDebt != nil {
					t.PendingDebt.MoveAfterPayment = dice.Total
				}
				return nil
			}
			p.Cash -= t.Ruleset.DetentionBail
		}
	} else {
		t.CanRollAgain = dice.IsDoubles
		if dice.IsDoubles {
			t.ConsecutiveDoubles++
			if t.ConsecutiveDoubles >= 3 {
				t.detain(p, "three consecutive doubles")
				return nil
			}
		} else {
			t.ConsecutiveDoubles = 0
		}
	}
	t.move(p, p.Position+dice.Total, true)
	t.land(p, dice.Total, 0, 0)
	return nil
}

func (t *turn) dice() DiceRoll {
	a, b := t.rng.Intn(6)+1, t.rng.Intn(6)+1
	return DiceRoll{a, b, a + b, a == b}
}

func (t *turn) release(p *Player, why string) {
	p.InDetention = false
	p.DetentionTurns = 0
	t.record("RELEASED_FROM_DETENTION", p, fmt.Sprintf("%s left Detention (%s).", p.Name, why))
}

func (t *turn) detain(p *Player, why string) {
	p.Position, p.DetentionTurns, p.InDetention = detentionIndex, 0, true
	t.CanRollAgain, t.ConsecutiveDoubles, t.Phase = false, 0, EndTurn
	t.record("SENT_TO_DETENTION", p, fmt.Sprintf("%s was sent to Detention (%s).", p.Name, why)).SpaceIndex = detentionIndex
}

func (t *turn) move(p *Player, target int, collect bool) {
	size := len(definitions.Spaces)
	next := (target%size + size) % size
	if collect && (target >= size || next < p.Position) {
		p.credit(t.Ruleset.StartSalary)
		t.record("START_SALARY", p, fmt.Sprintf("%s collected $%d passing Grand Start.", p.Name, t.Ruleset.StartSalary)).Amount = t.Ruleset.StartSalary
	}
	if next == 0 && t.Ruleset.LandOnStartBonus > 0 {
		p.credit(t.Ruleset.LandOnStartBonus)
	}
	p.Position = next
	t.record("PLAYER_MOVED", p, fmt.Sprintf("%s moved to %s.", p.Name, definitions.Spaces[next].Name)).SpaceIndex = next
}

func (t *turn) land(p *Player, diceTotal, transitMultiplier, utilityMultiplier int) {
	space := definitions.Spaces[p.Position]
	resume := t.afterLanding()
	t.Phase = resume
	switch space.Type {
	case "commons":
		if t.Ruleset.FreeParkingPot && t.CommonsPot > 0 {
			p.credit(t.CommonsPot)
			t.record("SYSTEM", p, fmt.Sprintf("%s collected $%d from City Commons.", p.Name, t.CommonsPot)).Amount = t.CommonsPot
			t.CommonsPot = 0
		}
	case "go_to_detention":
		t.detain(p, "landed on Go to Detention")
	case "tax":
		t.charge(p, Debt{"bank", space.TaxAmount, space.Name}, resume, nil)
	case "fortune", "civic":
		t.draw(p, space.Type, diceTotal)
	case "street", "transit", "utility":
		prop := t.Properties[space.Index]
		if prop.OwnerID == "" {
			t.PendingBuySpaceIndex = &space.Index
			t.Phase = Buy
		} else if prop.OwnerID != ID(p.ID) && !prop.Mortgaged {
			rent := Rent(t.State, space.Index, diceTotal, transitMultiplier, utilityMultiplier)
			t.charge(p, Debt{string(prop.OwnerID), rent, "Rent for " + space.Name}, resume, nil)
		}
	}
}

func (t *turn) deck(kind string) *[]string {
	if kind == "fortune" {
		return &t.FortuneDeck
	}
	return &t.CivicDeck
}

func (t *turn) returnPass(kind string) {
	for id, card := range cards {
		if card.Deck == kind && card.Effect.Kind == "get_out_free" {
			deck := t.deck(kind)
			*deck = append(*deck, id)
			return
		}
	}
}

func (t *turn) draw(p *Player, kind string, diceTotal int) {
	deck := t.deck(kind)
	if len(*deck) == 0 {
		return
	}
	id := (*deck)[0]
	card := cards[id]
	*deck = (*deck)[1:]
	effect := card.Effect
	if effect.Kind != "get_out_free" {
		*deck = append(*deck, id)
	}
	t.LastDrawnCard = &DrawnCard{card, p.ID, t.now}
	ev := t.record("CARD_DRAWN", p, fmt.Sprintf("%s drew %s: %q — %s", p.Name, kind, card.Title, card.Description))
	ev.Meta = map[string]any{"deck": kind, "cardId": id}
	resume := t.afterLanding()
	switch effect.Kind {
	case "collect":
		p.credit(effect.Amount)
	case "pay":
		t.charge(p, Debt{"bank", effect.Amount, card.Title}, resume, nil)
	case "move_to":
		t.move(p, *effect.SpaceIndex, effect.CollectStartIfPassed != nil && *effect.CollectStartIfPassed)
		t.land(p, diceTotal, 0, 0)
	case "move_relative":
		t.move(p, p.Position+effect.Delta, false)
		t.land(p, diceTotal, 0, 0)
	case "move_nearest":
		for offset := 1; offset <= len(definitions.Spaces); offset++ {
			next := p.Position + offset
			space := definitions.Spaces[next%len(definitions.Spaces)]
			if space.Type != effect.TargetType {
				continue
			}
			t.move(p, next, true)
			if effect.TargetType == "utility" {
				prop := t.Properties[p.Position]
				if prop.OwnerID != "" && prop.OwnerID != ID(p.ID) && !prop.Mortgaged {
					dice := t.dice()
					e := t.record("DICE_ROLLED", p, fmt.Sprintf("%s rolled %d + %d = %d for Utility assessment.", p.Name, dice.Die1, dice.Die2, dice.Total))
					e.Meta = map[string]any{"die1": dice.Die1, "die2": dice.Die2, "special": true}
					diceTotal = dice.Total
				}
				t.land(p, diceTotal, 0, effect.RentMultiplier)
			} else {
				t.land(p, diceTotal, effect.RentMultiplier, 0)
			}
			break
		}
	case "go_to_detention":
		t.detain(p, card.Title)
	case "get_out_free":
		p.GetOutOfDetentionCards = append(p.GetOutOfDetentionCards, kind)
	case "repairs":
		amount := 0
		for _, prop := range t.Properties {
			if prop.OwnerID == ID(p.ID) {
				if prop.Houses == 5 {
					amount += effect.PerHotel
				} else {
					amount += prop.Houses * effect.PerHouse
				}
			}
		}
		t.charge(p, Debt{"bank", amount, card.Title}, resume, nil)
	case "pay_each_player":
		var debts []Debt
		for _, peer := range t.Players {
			if peer != p && !peer.Bankrupt {
				debts = append(debts, Debt{peer.ID, effect.Amount, card.Title})
			}
		}
		if len(debts) > 0 {
			t.charge(p, debts[0], resume, debts[1:])
		}
	case "collect_each_player":
		t.collectFromPlayers(p, effect.Amount, card.Title, t.Players)
	}
}

func (t *turn) collectFromPlayers(recipient *Player, amount int, reason string, players []*Player) {
	for i, peer := range players {
		if peer == recipient || peer.Bankrupt {
			continue
		}
		t.charge(peer, Debt{recipient.ID, amount, reason}, t.afterLanding(), nil)
		if t.PendingDebt != nil {
			for _, remaining := range players[i+1:] {
				if !remaining.Bankrupt && remaining != recipient {
					t.PendingDebt.LaterDebtors = append(t.PendingDebt.LaterDebtors, remaining.ID)
				}
			}
			return
		}
	}
}
