package game

import (
	"slices"
	"time"
)

func action(kind string, p *Player) *Action {
	return &Action{Type: kind, PlayerID: p.ID}
}

// AutomaticAction selects one due timed or AI command from the same state
// version that will be updated in the database transaction.
func AutomaticAction(s *State, now time.Time, think time.Duration) *Action {
	if s.Phase == GameOver {
		return nil
	}
	p := s.Players[s.CurrentPlayerIndex]
	ms := now.UnixMilli()
	elapsed := time.Duration(0)
	if len(s.Events) > 0 {
		elapsed = time.Duration(ms-s.Events[len(s.Events)-1].At) * time.Millisecond
	}
	expired := s.TurnDeadlineAt != nil && ms >= *s.TurnDeadlineAt
	if a := s.Auction; a != nil {
		if ms >= a.EndsAt {
			return &Action{Type: "FINALIZE_AUCTION"}
		}
		if elapsed < think {
			return nil
		}
		for _, id := range a.EligiblePlayerIDs {
			bidder := s.Player(id)
			if bidder == nil || (!bidder.IsAI && !bidder.AITakeover) || ID(id) == a.HighestBidderID || slices.Contains(a.PassedPlayerIDs, id) {
				continue
			}
			space := definitions.Spaces[a.SpaceIndex]
			increment, budget := 10, space.Price
			switch bidder.AIDifficulty {
			case "easy":
				budget = space.Price * 85 / 100
			case "hard":
				budget = space.Price * 115 / 100
			}
			if bid := a.CurrentBid + increment; bid <= min(bidder.Cash-75, budget) {
				return &Action{Type: "PLACE_BID", PlayerID: id, Amount: bid}
			}
			return action("PASS_AUCTION", bidder)
		}
		return nil
	}
	if debt := s.PendingDebt; debt != nil {
		p = s.Player(debt.DebtorID)
		if p == nil || (!expired && (!(p.IsAI || p.AITakeover) || elapsed < think)) {
			return nil
		}
		if p.Cash >= debt.Amount {
			return action("PAY_DEBT", p)
		}
		for _, prop := range s.propertiesOf(p.ID) {
			space := definitions.Spaces[prop.SpaceIndex]
			if prop.Houses > 0 {
				top := true
				for _, i := range definitions.ColorGroups[space.ColorGroup].Spaces {
					if s.Properties[i].Houses > prop.Houses {
						top = false
						break
					}
				}
				if top || !s.Ruleset.EvenBuildingRequired {
					return &Action{Type: "SELL_HOUSE", PlayerID: p.ID, SpaceIndex: &prop.SpaceIndex}
				}
			}
			if !prop.Mortgaged && !groupHasBuildings(s, space.ColorGroup) {
				return &Action{Type: "MORTGAGE_PROPERTY", PlayerID: p.ID, SpaceIndex: &prop.SpaceIndex}
			}
		}
		return action("DECLARE_BANKRUPTCY", p)
	}
	if p.IsAI || p.AITakeover {
		if elapsed < think {
			return nil
		}
		for _, pOffer := range s.Trades {
			if pOffer.Status == "pending" && pOffer.RecipientID == p.ID {
				value := func(cash int, props []int, cards int) int {
					total := cash + 50*cards
					for _, i := range props {
						if prop := s.Properties[i]; prop != nil {
							if prop.Mortgaged {
								total += definitions.Spaces[i].MortgageValue
							} else {
								total += definitions.Spaces[i].Price
							}
						}
					}
					return total
				}
				incoming := value(pOffer.OfferCash, pOffer.OfferProperties, pOffer.OfferJailCards)
				outgoing := value(pOffer.RequestCash, pOffer.RequestProperties, pOffer.RequestJailCards)
				kind := "REJECT_TRADE"
				t := turn{State: s}
				if _, _, _, _, err := t.validateTrade(pOffer); err == nil && incoming >= outgoing {
					kind = "ACCEPT_TRADE"
				}
				return &Action{Type: kind, PlayerID: p.ID, TradeID: pOffer.ID}
			}
		}
	}
	if !expired && (!(p.IsAI || p.AITakeover) || elapsed < think) {
		return nil
	}
	switch s.Phase {
	case Roll:
		if !p.InDetention && (p.IsAI || p.AITakeover) && p.AIDifficulty != "easy" && s.TurnNumber%5 == 0 {
			if proposal := strategicTrade(s, p); proposal != nil {
				return proposal
			}
		}
		if p.InDetention && (p.IsAI || p.AITakeover) && len(p.GetOutOfDetentionCards) > 0 {
			return action("USE_DETENTION_CARD", p)
		}
		return action("ROLL_DICE", p)
	case Buy:
		space := definitions.Spaces[*s.PendingBuySpaceIndex]
		reserve := 100
		if p.AIDifficulty == "hard" {
			reserve = 75
		}
		if p.AIDifficulty == "easy" {
			reserve = 150
		}
		if (p.IsAI || p.AITakeover) && p.Cash >= space.Price+reserve {
			return action("BUY_PROPERTY", p)
		}
		return action("DECLINE_PROPERTY", p)
	case EndTurn:
		if (p.IsAI || p.AITakeover) && !expired {
			for _, prop := range s.propertiesOf(p.ID) {
				space := definitions.Spaces[prop.SpaceIndex]
				if space.Type != "street" || prop.Houses == 5 || !ownedGroup(s, prop.OwnerID, space.ColorGroup) || p.Cash < space.HouseCost+220 {
					continue
				}
				if prop.Houses < 4 && s.HousesAvailable == 0 || prop.Houses == 4 && s.HotelsAvailable == 0 {
					continue
				}
				buildable := true
				for _, i := range definitions.ColorGroups[space.ColorGroup].Spaces {
					test := s.Properties[i]
					if test.Mortgaged || (s.Ruleset.EvenBuildingRequired && test.Houses < prop.Houses) {
						buildable = false
						break
					}
				}
				if buildable {
					return &Action{Type: "BUILD_HOUSE", PlayerID: p.ID, SpaceIndex: &prop.SpaceIndex}
				}
			}
		}
		return action("END_TURN", p)
	}
	return nil
}

func strategicTrade(s *State, p *Player) *Action {
	now := time.UnixMilli(s.Events[len(s.Events)-1].At)
	for _, trade := range s.Trades {
		if trade.ProposerID == p.ID && (trade.Status == "pending" || time.UnixMilli(trade.CreatedAt).After(now.Add(-time.Minute))) {
			return nil
		}
	}
	for _, space := range definitions.Spaces {
		prop := s.Properties[space.Index]
		if space.Type != "street" || prop.OwnerID == "" || prop.OwnerID == ID(p.ID) || groupHasBuildings(s, space.ColorGroup) {
			continue
		}
		complete := true
		for _, index := range definitions.ColorGroups[space.ColorGroup].Spaces {
			if index != space.Index && s.Properties[index].OwnerID != ID(p.ID) {
				complete = false
				break
			}
		}
		peer := s.Player(string(prop.OwnerID))
		offer := space.Price * 14 / 10
		if complete && peer != nil && !peer.Bankrupt && p.Cash >= offer+200 {
			return &Action{Type: "PROPOSE_TRADE", PlayerID: p.ID, RecipientID: peer.ID, OfferCash: offer, RequestProperties: []int{space.Index}}
		}
	}
	return nil
}
