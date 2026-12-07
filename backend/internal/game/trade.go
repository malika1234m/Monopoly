package game

import (
	"errors"
	"fmt"
	"math"
	"slices"
	"time"
)

const tradeTTL = 10 * time.Minute

func ExpireTrades(s *State, now time.Time) []Event {
	t := turn{State: s, now: now.UnixMilli()}
	for _, proposal := range s.Trades {
		if proposal.Status == "pending" && t.now-proposal.CreatedAt >= tradeTTL.Milliseconds() {
			proposal.Status = "cancelled"
			e := t.record("TRADE_CANCELLED", s.Player(proposal.ProposerID), "A trade proposal expired.")
			e.Meta = map[string]any{"tradeId": proposal.ID}
		}
	}
	if len(t.events) > 0 {
		return t.commit()
	}
	return nil
}

func (t *turn) tradeAssets(p *Player, cash, passes int, properties []int) (int, error) {
	if p == nil || p.Bankrupt || cash < 0 || passes < 0 || cash > p.Cash || passes > len(p.GetOutOfDetentionCards) || len(properties) > len(t.Properties) {
		return 0, errors.New("invalid or unavailable trade assets")
	}
	seen := make(map[int]bool, len(properties))
	fee := 0
	for _, i := range properties {
		prop := t.Properties[i]
		if prop == nil || prop.OwnerID != ID(p.ID) || groupHasBuildings(t.State, definitions.Spaces[i].ColorGroup) || seen[i] {
			return 0, errors.New("trade contains an unavailable or duplicate property")
		}
		seen[i] = true
		if prop.Mortgaged {
			fee += t.transferFee(i)
		}
	}
	return fee, nil
}

func (t *turn) transferFee(i int) int {
	return int(math.Ceil(float64(definitions.Spaces[i].MortgageValue) * t.Ruleset.MortgageInterestRate))
}

func (t *turn) validateTrade(proposal *Trade) (*Player, *Player, int, int, error) {
	sender, receiver := t.Player(proposal.ProposerID), t.Player(proposal.RecipientID)
	if sender == receiver {
		return nil, nil, 0, 0, errors.New("trading requires two different players")
	}
	receiverFee, err := t.tradeAssets(sender, proposal.OfferCash, proposal.OfferJailCards, proposal.OfferProperties)
	if err != nil {
		return nil, nil, 0, 0, err
	}
	senderFee, err := t.tradeAssets(receiver, proposal.RequestCash, proposal.RequestJailCards, proposal.RequestProperties)
	if err != nil {
		return nil, nil, 0, 0, err
	}
	if sender.Cash-proposal.OfferCash+proposal.RequestCash < senderFee || receiver.Cash-proposal.RequestCash+proposal.OfferCash < receiverFee {
		return nil, nil, 0, 0, errors.New("a player cannot pay the mortgage transfer fees")
	}
	return sender, receiver, senderFee, receiverFee, nil
}

func (t *turn) tradeAction(p *Player, action Action) error {
	if t.Phase == Bidding {
		return errors.New("trading is paused during auctions")
	}
	a := action
	if a.Type == "PROPOSE_TRADE" {
		pending := 0
		for _, proposal := range t.Trades {
			if proposal.ProposerID == p.ID && proposal.Status == "pending" {
				pending++
			}
		}
		if pending >= 3 || (a.OfferCash == 0 && a.OfferJailCards == 0 && a.RequestCash == 0 && a.RequestJailCards == 0 && len(a.OfferProperties)+len(a.RequestProperties) == 0) {
			return errors.New("the trade is empty or the proposal limit was reached")
		}
		proposal := &Trade{
			ID:         fmt.Sprintf("%s:trade:%d", t.MatchID, t.Version+1),
			ProposerID: p.ID, RecipientID: a.RecipientID, OfferCash: a.OfferCash, RequestCash: a.RequestCash,
			OfferJailCards: a.OfferJailCards, RequestJailCards: a.RequestJailCards,
			OfferProperties: append([]int{}, a.OfferProperties...), RequestProperties: append([]int{}, a.RequestProperties...),
			Status: "pending", CreatedAt: t.now,
		}
		_, recipient, _, _, err := t.validateTrade(proposal)
		if err != nil {
			return err
		}
		t.Trades = append(t.Trades, proposal)
		ev := t.record("TRADE_PROPOSED", p, fmt.Sprintf("%s proposed a trade to %s.", p.Name, recipient.Name))
		ev.TargetID, ev.Meta = recipient.ID, map[string]any{"tradeId": proposal.ID}
		return nil
	}

	idx := slices.IndexFunc(t.Trades, func(proposal *Trade) bool {
		return proposal.ID == a.TradeID && proposal.Status == "pending" && t.now-proposal.CreatedAt < tradeTTL.Milliseconds()
	})
	if idx == -1 {
		return errors.New("no pending trade found")
	}
	proposal := t.Trades[idx]
	evKind := ""
	switch a.Type {
	case "CANCEL_TRADE":
		if proposal.ProposerID != p.ID {
			return errors.New("only the proposer may cancel this trade")
		}
		proposal.Status, evKind = "cancelled", "TRADE_CANCELLED"
	case "REJECT_TRADE":
		if proposal.RecipientID != p.ID {
			return errors.New("only the recipient may reject this trade")
		}
		proposal.Status, evKind = "rejected", "TRADE_REJECTED"
	case "ACCEPT_TRADE":
		if proposal.RecipientID != p.ID {
			return errors.New("only the recipient may accept this trade")
		}
		sender, receiver, senderFee, receiverFee, err := t.validateTrade(proposal)
		if err != nil {
			return err
		}
		sender.credit(proposal.RequestCash - proposal.OfferCash - senderFee)
		receiver.credit(proposal.OfferCash - proposal.RequestCash - receiverFee)
		for _, i := range proposal.OfferProperties {
			t.Properties[i].OwnerID = ID(receiver.ID)
		}
		for _, i := range proposal.RequestProperties {
			t.Properties[i].OwnerID = ID(sender.ID)
		}
		outgoing := slices.Clone(sender.GetOutOfDetentionCards[:proposal.OfferJailCards])
		incoming := slices.Clone(receiver.GetOutOfDetentionCards[:proposal.RequestJailCards])
		sender.GetOutOfDetentionCards = append(sender.GetOutOfDetentionCards[proposal.OfferJailCards:], incoming...)
		receiver.GetOutOfDetentionCards = append(receiver.GetOutOfDetentionCards[proposal.RequestJailCards:], outgoing...)
		sender.Stats.TradesCompleted++
		receiver.Stats.TradesCompleted++
		proposal.Status, evKind = "accepted", "TRADE_ACCEPTED"
		for _, other := range t.Trades {
			if other.Status == "pending" {
				if _, _, _, _, err := t.validateTrade(other); err != nil {
					other.Status = "cancelled"
				}
			}
		}
	}
	ev := t.record(evKind, p, fmt.Sprintf("%s %s the trade.", p.Name, proposal.Status))
	ev.Meta = map[string]any{"tradeId": proposal.ID}
	return nil
}
