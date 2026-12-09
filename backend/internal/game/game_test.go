package game

import (
	"encoding/json"
	"testing"
	"time"
)

type numbers []int

func (r *numbers) Intn(n int) int {
	if len(*r) == 0 {
		return 0
	}
	value := (*r)[0]
	*r = (*r)[1:]
	return value % n
}

var start = time.Unix(1700000000, 0)

func fixture(t testing.TB) *State {
	t.Helper()
	state, err := New("m_test", "online", Rules("classic"), []PlayerSetup{
		{ID: "p1", UserID: "u1", Name: "Ada", Token: "compass"},
		{ID: "p2", UserID: "u2", Name: "Grace", Token: "anchor"},
		{ID: "p3", UserID: "u3", Name: "Katherine", Token: "crown"},
	}, new(numbers), start)
	if err != nil {
		t.Fatal(err)
	}
	return state
}

func apply(t testing.TB, s *State, a Action, values ...int) []Event {
	t.Helper()
	rng := numbers(values)
	events, err := Apply(s, a, &rng, start.Add(time.Second))
	if err != nil {
		t.Fatalf("%s: %v", a.Type, err)
	}
	return events
}

func TestPurchaseRentAndTurnValidation(t *testing.T) {
	s := fixture(t)
	s.Players[0].Position = 36
	before, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Apply(s, Action{Type: "ROLL_DICE", PlayerID: "p2"}, new(numbers), start); err == nil {
		t.Fatal("accepted an out-of-turn roll")
	}
	after, err := json.Marshal(s)
	if err != nil {
		t.Fatal(err)
	}
	if string(before) != string(after) {
		t.Fatal("invalid command changed snapshot")
	}
	events := apply(t, s, Action{Type: "ROLL_DICE", PlayerID: "p1"}, 1, 2)
	if events[0].Type != "DICE_ROLLED" || s.Players[0].Position != 1 || s.Players[0].Cash != 1700 || s.Phase != Buy {
		t.Fatalf("incorrect dice result: %+v phase %s", s.LastDice, s.Phase)
	}
	apply(t, s, Action{Type: "BUY_PROPERTY", PlayerID: "p1"})
	apply(t, s, Action{Type: "END_TURN", PlayerID: "p1"})
	s.Players[1].Position = 36
	apply(t, s, Action{Type: "ROLL_DICE", PlayerID: "p2"}, 1, 2)
	if s.Properties[1].OwnerID != "p1" || s.Players[0].Cash != 1642 || s.Players[1].Cash != 1698 {
		t.Fatalf("unexpected rent balances: %d %d", s.Players[0].Cash, s.Players[1].Cash)
	}
}

func TestAuctionAndTrade(t *testing.T) {
	s := fixture(t)
	s.Players[0].Position = 36
	apply(t, s, Action{Type: "ROLL_DICE", PlayerID: "p1"}, 1, 2)
	apply(t, s, Action{Type: "DECLINE_PROPERTY", PlayerID: "p1"})
	apply(t, s, Action{Type: "PLACE_BID", PlayerID: "p2", Amount: 75})
	apply(t, s, Action{Type: "PASS_AUCTION", PlayerID: "p1"})
	apply(t, s, Action{Type: "PASS_AUCTION", PlayerID: "p3"})
	if s.Auction != nil || s.Properties[1].OwnerID != "p2" || s.Players[1].Cash != 1425 {
		t.Fatal("failed auction settlement")
	}
	s.Players[1].GetOutOfDetentionCards = []string{"fortune"}
	apply(t, s, Action{Type: "PROPOSE_TRADE", PlayerID: "p1", RecipientID: "p2", OfferCash: 100, RequestProperties: []int{1}, RequestJailCards: 1})
	trade := s.Trades[0]
	apply(t, s, Action{Type: "ACCEPT_TRADE", PlayerID: "p2", TradeID: trade.ID})
	if s.Properties[1].OwnerID != "p1" || len(s.Players[0].GetOutOfDetentionCards) != 1 || s.Players[1].Cash != 1525 {
		t.Fatal("trade assets did not change hands together")
	}
}

func TestRentDebtGetsTimeToResolveAfterTurnDeadline(t *testing.T) {
	s := fixture(t)
	s.Players[0].Position, s.Players[0].Cash = 14, 0
	s.Properties[16].OwnerID = "p2"
	expired := start.UnixMilli()
	s.TurnDeadlineAt = &expired
	apply(t, s, Action{Type: "ROLL_DICE", PlayerID: "p1"}, 0, 0)
	if s.Phase != DebtResolution || s.PendingDebt.Amount != 14 {
		t.Fatalf("expected rent debt, got %+v", s.PendingDebt)
	}
	if action := AutomaticAction(s, start.Add(2*time.Second), time.Millisecond); action != nil {
		t.Fatalf("liquidation started before the player could respond: %+v", action)
	}
	if action := AutomaticAction(s, time.UnixMilli(*s.TurnDeadlineAt), time.Millisecond); action == nil || action.Type != "DECLARE_BANKRUPTCY" {
		t.Fatalf("expected debt automation after the new deadline, got %+v", action)
	}
}

func TestBuildingsMortgagesAndGroupRates(t *testing.T) {
	s := fixture(t)
	for _, i := range []int{1, 3} {
		s.Properties[i].OwnerID = "p1"
	}
	if Rent(s, 1, 0, 0, 0) != 4 {
		t.Fatal("missing color-group rent")
	}
	for build := 0; build < 5; build++ {
		for _, i := range []int{1, 3} {
			apply(t, s, Action{Type: "BUILD_HOUSE", PlayerID: "p1", SpaceIndex: &i})
		}
	}
	if s.Properties[1].Houses != 5 || s.HousesAvailable != 32 || s.HotelsAvailable != 10 || Rent(s, 1, 0, 0, 0) != 250 {
		t.Fatal("hotel upgrade or rent is wrong")
	}
	for sell := 0; sell < 5; sell++ {
		for _, i := range []int{1, 3} {
			apply(t, s, Action{Type: "SELL_HOUSE", PlayerID: "p1", SpaceIndex: &i})
		}
	}
	i := 1
	apply(t, s, Action{Type: "MORTGAGE_PROPERTY", PlayerID: "p1", SpaceIndex: &i})
	if Rent(s, i, 0, 0, 0) != 0 || Rent(s, 3, 0, 0, 0) != 8 {
		t.Fatal("mortgage rent is wrong")
	}
	apply(t, s, Action{Type: "UNMORTGAGE_PROPERTY", PlayerID: "p1", SpaceIndex: &i})
	if s.Properties[i].Mortgaged || s.HousesAvailable != 32 || s.HotelsAvailable != 12 {
		t.Fatal("bank supply leaked")
	}
}

func TestDetentionCardAndBankruptcy(t *testing.T) {
	s := fixture(t)
	s.Players[0].Position = 1
	s.ConsecutiveDoubles = 2
	apply(t, s, Action{Type: "ROLL_DICE", PlayerID: "p1"})
	if !s.Players[0].InDetention || s.Players[0].Position != 10 {
		t.Fatal("third doubles must detain")
	}
	s.Phase = Roll
	s.Players[0].GetOutOfDetentionCards = []string{"civic"}
	apply(t, s, Action{Type: "USE_DETENTION_CARD", PlayerID: "p1"})
	if s.Players[0].InDetention || len(s.Players[0].GetOutOfDetentionCards) != 0 {
		t.Fatal("release pass failed")
	}
	s.Players[0].Position = 7
	s.Players[0].Cash = 0
	s.Properties[12].OwnerID = "p2"
	apply(t, s, Action{Type: "ROLL_DICE", PlayerID: "p1"}, 1, 2)
	if s.Phase != DebtResolution || s.PendingDebt.Amount != 20 {
		t.Fatal("unpaid utility rent did not create debt")
	}
	apply(t, s, Action{Type: "DECLARE_BANKRUPTCY", PlayerID: "p1"})
	if !s.Players[0].Bankrupt || s.CurrentPlayerIndex != 1 {
		t.Fatal("did not eliminate bankrupt player")
	}
	apply(t, s, Action{Type: "DECLARE_BANKRUPTCY", PlayerID: "p2"})
	if s.Phase != GameOver || s.WinnerID != "p3" || len(s.Rankings) != 3 {
		t.Fatal("winner or ranking missing")
	}
}

func TestCardUsesExistingDeckIDs(t *testing.T) {
	s := fixture(t)
	s.Players[0].Position = 2
	for id, card := range cards {
		if card.Deck == "fortune" && card.Effect.Kind == "collect" {
			s.FortuneDeck = []string{id}
			break
		}
	}
	apply(t, s, Action{Type: "ROLL_DICE", PlayerID: "p1"}, 1, 2)
	if s.LastDrawnCard == nil || s.Players[0].Cash != 1500+s.LastDrawnCard.Card.Effect.Amount {
		t.Fatal("fortune deck action failed")
	}
}

func BenchmarkRent(b *testing.B) {
	s := fixture(b)
	s.Properties[1].OwnerID = "p1"
	s.Properties[3].OwnerID = "p1"
	for b.Loop() {
		_ = Rent(s, 3, 7, 0, 0)
	}
}
