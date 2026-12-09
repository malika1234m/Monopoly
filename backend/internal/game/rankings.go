package game

import (
	"errors"
	"fmt"
	"sort"
)

func (s *State) NetWorth(p *Player) int {
	if p.Bankrupt {
		return 0
	}
	total := p.Cash
	for _, prop := range s.propertiesOf(p.ID) {
		space := definitions.Spaces[prop.SpaceIndex]
		if prop.Mortgaged {
			total += space.MortgageValue
		} else {
			total += space.Price
		}
		total += prop.Houses * space.HouseCost
	}
	return total
}

func (t *turn) finish() {
	t.Phase = GameOver
	t.EndedAt = &t.now
	t.TurnDeadlineAt, t.PendingBuySpaceIndex, t.Auction, t.PendingDebt = nil, nil, nil, nil
	order := append([]*Player{}, t.Players...)
	sort.SliceStable(order, func(i, j int) bool {
		a, b := order[i], order[j]
		if a.Bankrupt != b.Bankrupt {
			return !a.Bankrupt
		}
		if a.Bankrupt && a.BankruptcyRank != nil && b.BankruptcyRank != nil {
			return *a.BankruptcyRank < *b.BankruptcyRank
		}
		return t.NetWorth(a) > t.NetWorth(b)
	})
	t.WinnerID = ID(order[0].ID)
	for i, p := range order {
		t.Rankings = append(t.Rankings, FinalRanking{
			Rank: i + 1, PlayerID: p.ID, UserID: p.UserID, Name: p.Name, Token: p.Token, NetWorth: t.NetWorth(p),
			Cash: p.Cash, PropertiesOwned: len(t.propertiesOf(p.ID)), Bankrupt: p.Bankrupt, Stats: p.Stats,
		})
	}
	t.record("GAME_OVER", order[0], fmt.Sprintf("%s wins the match!", order[0].Name))
}

func (t *turn) bankruptcy(p *Player) error {
	debt := t.PendingDebt
	isDebtor := debt != nil && debt.DebtorID == p.ID
	if !isDebtor && (t.current() != p || t.Phase == Bidding || t.Phase == DebtResolution) {
		return errors.New("bankruptcy requires your turn or an outstanding debt")
	}
	rank := t.activeCount()
	p.Bankrupt, p.BankruptcyRank = true, &rank
	t.PendingDebt = nil
	t.PendingBuySpaceIndex = nil
	creditor, resume := (*Player)(nil), EndTurn
	if isDebtor {
		creditor, resume = t.Player(debt.CreditorID), debt.ResumePhase
	}
	cash := p.Cash
	p.Cash = 0
	for _, trade := range t.Trades {
		if trade.Status == "pending" && (trade.ProposerID == p.ID || trade.RecipientID == p.ID) {
			trade.Status = "cancelled"
		}
	}
	var forAuction []int
	for _, prop := range t.propertiesOf(p.ID) {
		if prop.Houses == 5 {
			t.HotelsAvailable++
		} else {
			t.HousesAvailable += prop.Houses
		}
		cash += prop.Houses * (definitions.Spaces[prop.SpaceIndex].HouseCost / 2)
		prop.Houses = 0
		if creditor != nil && !creditor.Bankrupt {
			prop.OwnerID = ID(creditor.ID)
			if prop.Mortgaged {
				cash -= t.transferFee(prop.SpaceIndex)
			}
		} else {
			prop.OwnerID, prop.Mortgaged = "", false
			forAuction = append(forAuction, prop.SpaceIndex)
		}
	}
	if creditor != nil && !creditor.Bankrupt {
		creditor.credit(max(-creditor.Cash, cash))
		creditor.GetOutOfDetentionCards = append(creditor.GetOutOfDetentionCards, p.GetOutOfDetentionCards...)
	} else {
		for _, card := range p.GetOutOfDetentionCards {
			t.returnPass(card)
		}
	}
	p.GetOutOfDetentionCards = []string{}
	t.record("PLAYER_BANKRUPT", p, p.Name+" declared bankruptcy.")
	switch {
	case t.activeCount() <= 1:
		t.finish()
	case len(forAuction) > 0 && t.Ruleset.AuctionsEnabled:
		t.PendingBankAuctionSpaces = append(t.PendingBankAuctionSpaces, forAuction[1:]...)
		t.startAuction(forAuction[0], "bank_bankruptcy", resume)
	case t.current() == p:
		t.advance()
	default:
		t.Phase = resume
		if isDebtor && creditor != nil && len(debt.LaterDebtors) > 0 {
			var remaining []*Player
			for _, id := range debt.LaterDebtors {
				if next := t.Player(id); next != nil {
					remaining = append(remaining, next)
				}
			}
			t.collectFromPlayers(creditor, debt.Amount, debt.Reason, remaining)
		}
	}
	return nil
}
