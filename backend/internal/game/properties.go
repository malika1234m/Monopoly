package game

import (
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
)

func (s *State) propertiesOf(playerID string) []*Property {
	var properties []*Property
	for i := range definitions.Spaces {
		if prop := s.Properties[i]; prop != nil && prop.OwnerID == ID(playerID) {
			properties = append(properties, prop)
		}
	}
	return properties
}

func ownedGroup(s *State, playerID ID, name string) bool {
	for _, i := range definitions.ColorGroups[name].Spaces {
		if s.Properties[i].OwnerID != playerID {
			return false
		}
	}
	return name != ""
}

func groupHasBuildings(s *State, name string) bool {
	for _, i := range definitions.ColorGroups[name].Spaces {
		if s.Properties[i].Houses > 0 {
			return true
		}
	}
	return false
}

func Rent(s *State, index, dice, transitMultiplier, utilityMultiplier int) int {
	prop := s.Properties[index]
	if prop == nil || prop.OwnerID == "" || prop.Mortgaged {
		return 0
	}
	space := definitions.Spaces[index]
	if space.Type == "street" {
		if prop.Houses > 0 {
			return space.RentLevels[prop.Houses]
		}
		if ownedGroup(s, prop.OwnerID, space.ColorGroup) {
			return space.RentLevels[0] * 2
		}
		return space.RentLevels[0]
	}
	count := 0
	for _, p := range s.Properties {
		if p.OwnerID == prop.OwnerID && definitions.Spaces[p.SpaceIndex].Type == space.Type {
			count++
		}
	}
	if space.Type == "transit" {
		return (25 << (count - 1)) * max(1, transitMultiplier)
	}
	if utilityMultiplier > 0 {
		return dice * utilityMultiplier
	}
	if count == 2 {
		return dice * 10
	}
	return dice * 4
}

func (t *turn) purchase(p *Player, index, price int, auction bool) {
	p.Cash -= price
	prop := t.Properties[index]
	prop.OwnerID = ID(p.ID)
	prop.Mortgaged = false
	p.Stats.PropertiesBought++
	kind := "PROPERTY_BOUGHT"
	verb := "purchased"
	if auction {
		p.Stats.AuctionsWon++
		kind, verb = "AUCTION_WON", "won the auction for"
	}
	ev := t.record(kind, p, fmt.Sprintf("%s %s %s for $%d.", p.Name, verb, definitions.Spaces[index].Name, price))
	ev.SpaceIndex, ev.Amount = index, price
}

func (t *turn) propertyAction(p *Player, a Action) error {
	if a.SpaceIndex == nil {
		return errors.New("a property index is required")
	}
	prop := t.Properties[*a.SpaceIndex]
	if prop == nil || prop.OwnerID != ID(p.ID) {
		return errors.New("this player does not own the property")
	}
	if t.Phase == Bidding {
		return errors.New("property management is paused during auctions")
	}
	if t.Phase == DebtResolution {
		if t.PendingDebt == nil || t.PendingDebt.DebtorID != p.ID || a.Type == "BUILD_HOUSE" || a.Type == "UNMORTGAGE_PROPERTY" {
			return errors.New("only the debtor may liquidate properties")
		}
	} else if t.current() != p {
		return errors.New("property management requires your turn")
	}
	space := definitions.Spaces[prop.SpaceIndex]
	kind, amount := "", 0
	switch a.Type {
	case "BUILD_HOUSE":
		if space.Type != "street" || prop.Houses == 5 || p.Cash < space.HouseCost || !ownedGroup(t.State, prop.OwnerID, space.ColorGroup) {
			return errors.New("building requires a complete group and available funds")
		}
		for _, i := range definitions.ColorGroups[space.ColorGroup].Spaces {
			sibling := t.Properties[i]
			if sibling.Mortgaged || (t.Ruleset.EvenBuildingRequired && sibling.Houses < prop.Houses) {
				return errors.New("build evenly and remove all group mortgages first")
			}
		}
		if prop.Houses == 4 {
			if t.HotelsAvailable == 0 {
				return errors.New("the bank has no hotels")
			}
			t.HotelsAvailable--
			t.HousesAvailable += 4
		} else {
			if t.HousesAvailable == 0 {
				return errors.New("the bank has no houses")
			}
			t.HousesAvailable--
		}
		prop.Houses++
		p.Cash -= space.HouseCost
		p.Stats.HousesBuilt++
		kind, amount = "BUILDING_BUILT", space.HouseCost
	case "SELL_HOUSE":
		if prop.Houses == 0 {
			return errors.New("there are no buildings on this property")
		}
		for _, i := range definitions.ColorGroups[space.ColorGroup].Spaces {
			if t.Ruleset.EvenBuildingRequired && t.Properties[i].Houses > prop.Houses {
				return errors.New("sell buildings evenly across the group")
			}
		}
		before := prop.Houses
		if before == 5 {
			prop.Houses = min(4, t.HousesAvailable)
			t.HousesAvailable -= prop.Houses
			t.HotelsAvailable++
		} else {
			prop.Houses--
			t.HousesAvailable++
		}
		kind, amount = "BUILDING_SOLD", (before-prop.Houses)*(space.HouseCost/2)
		p.credit(amount)
	case "MORTGAGE_PROPERTY":
		if prop.Mortgaged || groupHasBuildings(t.State, space.ColorGroup) {
			return errors.New("sell group buildings before mortgaging the deed")
		}
		prop.Mortgaged = true
		kind, amount = "PROPERTY_MORTGAGED", space.MortgageValue
		p.credit(amount)
	case "UNMORTGAGE_PROPERTY":
		cost := int(math.Ceil(float64(space.MortgageValue)*(1+t.Ruleset.MortgageInterestRate) - 1e-9))
		if !prop.Mortgaged || p.Cash < cost {
			return errors.New("cannot repay this mortgage")
		}
		prop.Mortgaged = false
		p.Cash -= cost
		kind, amount = "PROPERTY_UNMORTGAGED", cost
	}
	verb := strings.ToLower(strings.ReplaceAll(kind, "_", " "))
	ev := t.record(kind, p, fmt.Sprintf("%s: %s on %s for $%d.", p.Name, verb, space.Name, amount))
	ev.SpaceIndex, ev.Amount = prop.SpaceIndex, amount
	return nil
}

func (t *turn) startAuction(index int, startedBy, resume string) {
	auction := &Auction{
		ID:         fmt.Sprintf("%s:auction:%d:%d", t.MatchID, t.Version+1, index),
		SpaceIndex: index, TriggeredBy: startedBy, StartedAt: t.now,
		EndsAt: t.now + int64(t.Ruleset.AuctionInitialDurationSec)*1000, ResumePhaseAfter: resume,
		EligiblePlayerIDs: []string{}, PassedPlayerIDs: []string{}, BidHistory: []AuctionBid{},
	}
	for _, p := range t.Players {
		if !p.Bankrupt && p.Cash > 0 {
			auction.EligiblePlayerIDs = append(auction.EligiblePlayerIDs, p.ID)
		}
	}
	t.Auction = auction
	t.Phase = Bidding
	t.record("AUCTION_STARTED", nil, fmt.Sprintf("Live auction started for %s (list price $%d).", definitions.Spaces[index].Name, definitions.Spaces[index].Price)).SpaceIndex = index
}

func (t *turn) bid(p *Player, a Action) error {
	auction := t.Auction
	if t.Phase != Bidding || auction == nil || t.now >= auction.EndsAt {
		return errors.New("there is no open auction")
	}
	if !slices.Contains(auction.EligiblePlayerIDs, p.ID) || slices.Contains(auction.PassedPlayerIDs, p.ID) || auction.HighestBidderID == ID(p.ID) {
		return errors.New("this player cannot bid or pass now")
	}
	space := definitions.Spaces[auction.SpaceIndex]
	if a.Type == "PASS_AUCTION" {
		auction.PassedPlayerIDs = append(auction.PassedPlayerIDs, p.ID)
		t.record("AUCTION_PASS", p, fmt.Sprintf("%s passed on %s.", p.Name, space.Name)).SpaceIndex = space.Index
	} else {
		if a.Amount <= auction.CurrentBid || a.Amount > p.Cash {
			return errors.New("bid must exceed the current bid and fit the available cash")
		}
		auction.CurrentBid = a.Amount
		auction.HighestBidderID = ID(p.ID)
		auction.EndsAt = max(auction.EndsAt, t.now+int64(t.Ruleset.AuctionExtendDurationSec)*1000)
		auction.BidHistory = append(auction.BidHistory, AuctionBid{p.ID, a.Amount, t.now})
		ev := t.record("AUCTION_BID", p, fmt.Sprintf("%s bid $%d on %s.", p.Name, a.Amount, space.Name))
		ev.Amount, ev.SpaceIndex = a.Amount, space.Index
	}
	for _, id := range auction.EligiblePlayerIDs {
		if ID(id) != auction.HighestBidderID && !slices.Contains(auction.PassedPlayerIDs, id) {
			return nil
		}
	}
	t.settleAuction()
	return nil
}

func (t *turn) settleAuction() {
	auction := t.Auction
	winner := t.Player(string(auction.HighestBidderID))
	if winner != nil && !winner.Bankrupt && winner.Cash >= auction.CurrentBid {
		t.purchase(winner, auction.SpaceIndex, auction.CurrentBid, true)
	} else {
		t.record("AUCTION_NO_BIDS", nil, "No bids placed for "+definitions.Spaces[auction.SpaceIndex].Name+".").SpaceIndex = auction.SpaceIndex
	}
	t.Auction = nil
	if len(t.PendingBankAuctionSpaces) > 0 {
		index := t.PendingBankAuctionSpaces[0]
		t.PendingBankAuctionSpaces = t.PendingBankAuctionSpaces[1:]
		t.startAuction(index, "bank_bankruptcy", auction.ResumePhaseAfter)
	} else if t.current().Bankrupt {
		t.advance()
	} else {
		t.Phase = auction.ResumePhaseAfter
		t.deadline()
	}
}
