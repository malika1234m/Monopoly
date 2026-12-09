package game

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
)

const detentionIndex = 10

type turn struct {
	*State
	now    int64
	rng    RNG
	events []Event
}

func New(matchID, mode string, rules Ruleset, setups []PlayerSetup, rng RNG, now time.Time) (*State, error) {
	if len(setups) < rules.MinPlayers || len(setups) > min(rules.MaxPlayers, len(definitions.Tokens)) {
		return nil, errors.New("player count is outside the ruleset limits")
	}
	t := turn{State: &State{
		MatchID: matchID, Mode: mode, Ruleset: rules, TurnNumber: 1, Phase: Roll,
		Players: make([]*Player, 0, len(setups)), Properties: make(map[int]*Property),
		HousesAvailable: rules.HousesTotal, HotelsAvailable: rules.HotelsTotal,
		FortuneDeck: shuffledDeck(definitions.Fortune, rng), CivicDeck: shuffledDeck(definitions.Civic, rng),
		PendingBankAuctionSpaces: []int{}, Trades: []*Trade{}, Rankings: []FinalRanking{}, StartedAt: now.UnixMilli(),
	}, now: now.UnixMilli(), rng: rng}
	usedTokens, usedPlayers := map[string]bool{}, map[string]bool{}
	for _, member := range setups {
		if member.ID == "" || usedPlayers[member.ID] {
			return nil, errors.New("player identifiers must be unique")
		}
		usedPlayers[member.ID] = true
		var token Token
		for _, candidate := range definitions.Tokens {
			if usedTokens[candidate.ID] {
				continue
			}
			if token.ID == "" {
				token = candidate
			}
			if candidate.ID == member.Token {
				token = candidate
				break
			}
		}
		usedTokens[token.ID] = true
		avatar := member.Avatar
		if avatar == "" {
			avatar = token.ID
		}
		t.Players = append(t.Players, &Player{
			ID: member.ID, UserID: member.UserID, Name: member.Name, Avatar: avatar,
			Token: token.ID, Color: token.Color, IsAI: member.IsAI, AIDifficulty: member.AIDifficulty,
			IsConnected: true, Cash: rules.StartingCash, GetOutOfDetentionCards: []string{},
			Stats: PlayerStats{HighestCash: rules.StartingCash},
		})
	}
	for _, space := range definitions.Spaces {
		if space.Price > 0 {
			t.Properties[space.Index] = &Property{SpaceIndex: space.Index}
		}
	}
	t.CurrentPlayerIndex = rng.Intn(len(t.Players))
	t.deadline()
	t.record("GAME_STARTED", t.current(), fmt.Sprintf("Match started with %d players. %s rolls first.", len(t.Players), t.current().Name))
	t.commit()
	return t.State, nil
}

func (s *State) Player(id string) *Player {
	for _, p := range s.Players {
		if p.ID == id {
			return p
		}
	}
	return nil
}

func (s *State) Member(userID string) *Player {
	for _, p := range s.Players {
		if !p.IsAI && p.UserID == userID {
			return p
		}
	}
	return nil
}

func (t *turn) current() *Player { return t.Players[t.CurrentPlayerIndex] }

func (t *turn) deadline() {
	value := t.now + int64(t.Ruleset.TurnTimeLimitSec)*1000
	t.TurnDeadlineAt = &value
}

func (t *turn) record(kind string, p *Player, message string) *Event {
	event := Event{
		ID:   fmt.Sprintf("%s:%d:%d", t.MatchID, t.Version+1, len(t.events)+1),
		Type: kind, At: t.now, Message: message,
	}
	if p != nil {
		event.ActorID = p.ID
	}
	t.events = append(t.events, event)
	return &t.events[len(t.events)-1]
}

func (t *turn) commit() []Event {
	t.Version++
	t.Events = append(t.Events, t.events...)
	if len(t.Events) > 200 {
		t.Events = slices.Clone(t.Events[len(t.Events)-200:])
	}
	if t.events == nil {
		return []Event{}
	}
	return t.events
}

// Apply mutates the exclusive snapshot held by the caller only on a valid command.
// Internal commands must be kept behind the server's authorization boundary.
func Apply(state *State, action Action, rng RNG, now time.Time) ([]Event, error) {
	if state.Phase == GameOver {
		return nil, errors.New("this match has ended")
	}
	t := turn{State: state, now: now.UnixMilli(), rng: rng}
	if action.Type == "FINALIZE_AUCTION" {
		if t.Auction == nil || t.now < t.Auction.EndsAt {
			return nil, errors.New("the auction is still open or absent")
		}
		t.settleAuction()
		return t.commit(), nil
	}
	p := state.Player(action.PlayerID)
	if p == nil || p.Bankrupt {
		return nil, errors.New("invalid player")
	}
	if err := t.apply(p, action); err != nil {
		return nil, err
	}
	return t.commit(), nil
}

func (t *turn) apply(p *Player, a Action) error {
	switch a.Type {
	case "ROLL_DICE", "PAY_DETENTION_BAIL", "USE_DETENTION_CARD":
		if t.Phase != Roll || t.current() != p {
			return errors.New("this player cannot roll right now")
		}
		return t.rollAction(p, a.Type)
	case "BUY_PROPERTY", "DECLINE_PROPERTY":
		if t.Phase != Buy || t.current() != p || t.PendingBuySpaceIndex == nil {
			return errors.New("no purchase decision for this player")
		}
		index := *t.PendingBuySpaceIndex
		space := definitions.Spaces[index]
		if a.Type == "BUY_PROPERTY" {
			if p.Cash < space.Price || t.Properties[index].OwnerID != "" {
				return errors.New("this property cannot be purchased")
			}
			t.purchase(p, index, space.Price, false)
		}
		t.PendingBuySpaceIndex = nil
		t.Phase = t.afterLanding()
		if a.Type == "DECLINE_PROPERTY" && t.Ruleset.AuctionsEnabled {
			t.startAuction(index, p.ID, t.Phase)
		}
	case "END_TURN":
		if t.Phase != EndTurn || t.current() != p {
			return errors.New("this player cannot end the turn right now")
		}
		t.record("TURN_ENDED", p, p.Name+" ended their turn.")
		t.advance()
	case "PLACE_BID", "PASS_AUCTION":
		return t.bid(p, a)
	case "BUILD_HOUSE", "SELL_HOUSE", "MORTGAGE_PROPERTY", "UNMORTGAGE_PROPERTY":
		return t.propertyAction(p, a)
	case "PROPOSE_TRADE", "ACCEPT_TRADE", "REJECT_TRADE", "CANCEL_TRADE":
		return t.tradeAction(p, a)
	case "PAY_DEBT":
		debt := t.PendingDebt
		if t.Phase != DebtResolution || debt == nil || debt.DebtorID != p.ID || p.Cash < debt.Amount {
			return errors.New("no payable debt for this player")
		}
		t.PendingDebt = nil
		t.charge(p, Debt{debt.CreditorID, debt.Amount, debt.Reason}, debt.ResumePhase, debt.QueuedDebts)
		if debt.MoveAfterPayment > 0 && t.PendingDebt == nil {
			t.move(p, p.Position+debt.MoveAfterPayment, true)
			t.land(p, debt.MoveAfterPayment, 0, 0)
		}
		if len(debt.LaterDebtors) > 0 && t.PendingDebt == nil {
			players := make([]*Player, 0, len(debt.LaterDebtors))
			for _, id := range debt.LaterDebtors {
				if peer := t.Player(id); peer != nil {
					players = append(players, peer)
				}
			}
			if recipient := t.Player(debt.CreditorID); recipient != nil && !recipient.Bankrupt {
				t.collectFromPlayers(recipient, debt.Amount, debt.Reason, players)
			}
		}
	case "DECLARE_BANKRUPTCY":
		return t.bankruptcy(p)
	default:
		return errors.New("unknown game action")
	}
	return nil
}

func (t *turn) afterLanding() string {
	if t.CanRollAgain && !t.current().InDetention {
		return Roll
	}
	return EndTurn
}

func (t *turn) advance() {
	if t.activeCount() <= 1 {
		t.finish()
		return
	}
	for {
		t.CurrentPlayerIndex = (t.CurrentPlayerIndex + 1) % len(t.Players)
		if !t.current().Bankrupt {
			break
		}
	}
	t.TurnNumber++
	t.ConsecutiveDoubles = 0
	t.CanRollAgain = false
	t.Phase = Roll
	t.PendingBuySpaceIndex = nil
	t.deadline()
}

func (t *turn) activeCount() int {
	count := 0
	for _, p := range t.Players {
		if !p.Bankrupt {
			count++
		}
	}
	return count
}

func (p *Player) credit(amount int) {
	p.Cash += amount
	p.Stats.HighestCash = max(p.Stats.HighestCash, p.Cash)
}

func (t *turn) charge(p *Player, debt Debt, resume string, subsequent []Debt) {
	for {
		if p.Cash < debt.Amount {
			t.PendingDebt = &PendingDebt{
				DebtorID: p.ID, CreditorID: debt.CreditorID, Amount: debt.Amount,
				Reason: debt.Reason, ResumePhase: resume, QueuedDebts: subsequent,
			}
			t.Phase = DebtResolution
			t.deadline()
			t.record("DEBT_REQUIRED", p, fmt.Sprintf("%s owes $%d (%s).", p.Name, debt.Amount, debt.Reason)).Amount = debt.Amount
			return
		}
		if debt.Amount > 0 {
			p.Cash -= debt.Amount
			kind, recipient := "DEBT_SETTLED", "the Bank"
			reason := strings.ToLower(debt.Reason)
			if strings.Contains(reason, "rent") {
				kind = "RENT_PAID"
			} else if strings.Contains(reason, "tax") || strings.Contains(reason, "levy") || debt.Reason == "Wealth Assessment" {
				kind = "TAX_PAID"
			}
			creditor := t.Player(debt.CreditorID)
			if creditor != nil && !creditor.Bankrupt {
				creditor.credit(debt.Amount)
				recipient = creditor.Name
				if kind == "RENT_PAID" {
					creditor.Stats.RentCollected += debt.Amount
					p.Stats.RentPaid += debt.Amount
				}
			} else if debt.CreditorID == "bank" && kind == "TAX_PAID" && t.Ruleset.FreeParkingPot {
				t.CommonsPot += debt.Amount
			}
			ev := t.record(kind, p, fmt.Sprintf("%s paid $%d to %s (%s).", p.Name, debt.Amount, recipient, debt.Reason))
			ev.Amount = debt.Amount
			if creditor != nil {
				ev.TargetID = creditor.ID
			}
		}
		if len(subsequent) == 0 {
			t.Phase = resume
			return
		}
		debt, subsequent = subsequent[0], subsequent[1:]
	}
}
