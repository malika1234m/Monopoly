package game

type BoardSpace struct {
	Index         int    `json:"index"`
	ID            string `json:"id"`
	Name          string `json:"name"`
	ShortName     string `json:"shortName"`
	Type          string `json:"type"`
	ColorGroup    string `json:"colorGroup,omitempty"`
	Price         int    `json:"price,omitempty"`
	MortgageValue int    `json:"mortgageValue,omitempty"`
	HouseCost     int    `json:"houseCost,omitempty"`
	RentLevels    []int  `json:"rentLevels,omitempty"`
	TaxAmount     int    `json:"taxAmount,omitempty"`
	Subtitle      string `json:"subtitle,omitempty"`
}

type EventCard struct {
	ID          string     `json:"id"`
	Deck        string     `json:"deck"`
	Title       string     `json:"title"`
	Description string     `json:"description"`
	Effect      CardEffect `json:"effect"`
}

type Ruleset struct {
	Preset                    string  `json:"preset"`
	StartingCash              int     `json:"startingCash"`
	StartSalary               int     `json:"startSalary"`
	LandOnStartBonus          int     `json:"landOnStartBonus"`
	MinPlayers                int     `json:"minPlayers"`
	MaxPlayers                int     `json:"maxPlayers"`
	HousesTotal               int     `json:"housesTotal"`
	HotelsTotal               int     `json:"hotelsTotal"`
	DetentionBail             int     `json:"detentionBail"`
	MaxDetentionTurns         int     `json:"maxDetentionTurns"`
	FreeParkingPot            bool    `json:"freeParkingPot"`
	AuctionsEnabled           bool    `json:"auctionsEnabled"`
	EvenBuildingRequired      bool    `json:"evenBuildingRequired"`
	MortgageInterestRate      float64 `json:"mortgageInterestRate"`
	TurnTimeLimitSec          int     `json:"turnTimeLimitSec"`
	AuctionInitialDurationSec int     `json:"auctionInitialDurationSec"`
	AuctionExtendDurationSec  int     `json:"auctionExtendDurationSec"`
}

type Property struct {
	SpaceIndex int  `json:"spaceIndex"`
	OwnerID    ID   `json:"ownerId"`
	Houses     int  `json:"houses"`
	Mortgaged  bool `json:"mortgaged"`
}

type PlayerStats struct {
	TurnsTaken       int `json:"turnsTaken"`
	PropertiesBought int `json:"propertiesBought"`
	AuctionsWon      int `json:"auctionsWon"`
	TradesCompleted  int `json:"tradesCompleted"`
	RentCollected    int `json:"rentCollected"`
	RentPaid         int `json:"rentPaid"`
	HousesBuilt      int `json:"housesBuilt"`
	HighestCash      int `json:"highestCash"`
}

type Player struct {
	ID                     string      `json:"id"`
	UserID                 string      `json:"userId"`
	Name                   string      `json:"name"`
	Avatar                 string      `json:"avatar"`
	Token                  string      `json:"token"`
	Color                  string      `json:"color"`
	IsAI                   bool        `json:"isAI"`
	AIDifficulty           string      `json:"aiDifficulty,omitempty"`
	IsConnected            bool        `json:"isConnected"`
	DisconnectedAt         *int64      `json:"disconnectedAt"`
	AITakeover             bool        `json:"aiTakeover"`
	Cash                   int         `json:"cash"`
	Position               int         `json:"position"`
	InDetention            bool        `json:"inDetention"`
	DetentionTurns         int         `json:"detentionTurns"`
	GetOutOfDetentionCards []string    `json:"getOutOfDetentionCards"`
	Bankrupt               bool        `json:"bankrupt"`
	BankruptcyRank         *int        `json:"bankruptcyRank"`
	Stats                  PlayerStats `json:"stats"`
}

type AuctionBid struct {
	PlayerID string `json:"playerId"`
	Amount   int    `json:"amount"`
	At       int64  `json:"at"`
}

type Auction struct {
	ID                string       `json:"id"`
	SpaceIndex        int          `json:"spaceIndex"`
	TriggeredBy       string       `json:"triggeredBy"`
	CurrentBid        int          `json:"currentBid"`
	HighestBidderID   ID           `json:"highestBidderId"`
	EligiblePlayerIDs []string     `json:"eligiblePlayerIds"`
	PassedPlayerIDs   []string     `json:"passedPlayerIds"`
	StartedAt         int64        `json:"startedAt"`
	EndsAt            int64        `json:"endsAt"`
	BidHistory        []AuctionBid `json:"bidHistory"`
	ResumePhaseAfter  string       `json:"resumePhaseAfter"`
}

type Trade struct {
	ID                string `json:"id"`
	ProposerID        string `json:"proposerId"`
	RecipientID       string `json:"recipientId"`
	OfferCash         int    `json:"offerCash"`
	OfferProperties   []int  `json:"offerProperties"`
	OfferJailCards    int    `json:"offerJailCards"`
	RequestCash       int    `json:"requestCash"`
	RequestProperties []int  `json:"requestProperties"`
	RequestJailCards  int    `json:"requestJailCards"`
	Status            string `json:"status"`
	CreatedAt         int64  `json:"createdAt"`
}

type PendingDebt struct {
	DebtorID         string   `json:"debtorId"`
	CreditorID       string   `json:"creditorId"`
	Amount           int      `json:"amount"`
	Reason           string   `json:"reason"`
	ResumePhase      string   `json:"resumePhase"`
	QueuedDebts      []Debt   `json:"queuedDebts,omitempty"`
	MoveAfterPayment int      `json:"moveAfterPayment,omitempty"`
	LaterDebtors     []string `json:"laterDebtors,omitempty"`
}

type DiceRoll struct {
	Die1      int  `json:"die1"`
	Die2      int  `json:"die2"`
	Total     int  `json:"total"`
	IsDoubles bool `json:"isDoubles"`
}

type Event struct {
	ID         string         `json:"id"`
	At         int64          `json:"at"`
	ActorID    string         `json:"actorId,omitempty"`
	TargetID   string         `json:"targetId,omitempty"`
	SpaceIndex int            `json:"spaceIndex,omitempty"`
	Amount     int            `json:"amount,omitempty"`
	Message    string         `json:"message"`
	Meta       map[string]any `json:"meta,omitempty"`
	Type       string         `json:"type"`
}

type FinalRanking struct {
	Rank            int         `json:"rank"`
	PlayerID        string      `json:"playerId"`
	UserID          string      `json:"userId"`
	Name            string      `json:"name"`
	Token           string      `json:"token"`
	NetWorth        int         `json:"netWorth"`
	Cash            int         `json:"cash"`
	PropertiesOwned int         `json:"propertiesOwned"`
	Bankrupt        bool        `json:"bankrupt"`
	Stats           PlayerStats `json:"stats"`
}

type State struct {
	MatchID                  string            `json:"matchId"`
	Mode                     string            `json:"mode"`
	Ruleset                  Ruleset           `json:"ruleset"`
	TurnNumber               int               `json:"turnNumber"`
	CurrentPlayerIndex       int               `json:"currentPlayerIndex"`
	Phase                    string            `json:"phase"`
	ConsecutiveDoubles       int               `json:"consecutiveDoubles"`
	CanRollAgain             bool              `json:"canRollAgain"`
	LastDice                 *DiceRoll         `json:"lastDice"`
	PendingBuySpaceIndex     *int              `json:"pendingBuySpaceIndex"`
	LastDrawnCard            *DrawnCard        `json:"lastDrawnCard"`
	Players                  []*Player         `json:"players"`
	Properties               map[int]*Property `json:"properties"`
	HousesAvailable          int               `json:"housesAvailable"`
	HotelsAvailable          int               `json:"hotelsAvailable"`
	CommonsPot               int               `json:"commonsPot"`
	FortuneDeck              []string          `json:"fortuneDeck"`
	CivicDeck                []string          `json:"civicDeck"`
	Auction                  *Auction          `json:"auction"`
	PendingBankAuctionSpaces []int             `json:"pendingBankAuctionSpaces"`
	PendingDebt              *PendingDebt      `json:"pendingDebt"`
	Trades                   []*Trade          `json:"trades"`
	Events                   []Event           `json:"events"`
	WinnerID                 ID                `json:"winnerId"`
	Rankings                 []FinalRanking    `json:"rankings"`
	StartedAt                int64             `json:"startedAt"`
	EndedAt                  *int64            `json:"endedAt"`
	TurnDeadlineAt           *int64            `json:"turnDeadlineAt"`
	Version                  int               `json:"version"`
}

type PlayerSetup struct {
	ID           string `json:"id"`
	UserID       string `json:"userId"`
	Name         string `json:"name"`
	Avatar       string `json:"avatar,omitempty"`
	Token        string `json:"token"`
	IsAI         bool   `json:"isAI,omitempty"`
	AIDifficulty string `json:"aiDifficulty,omitempty"`
}

type DrawnCard struct {
	Card     EventCard `json:"card"`
	PlayerID string    `json:"playerId"`
	At       int64     `json:"at"`
}

type Debt struct {
	CreditorID string `json:"creditorId"`
	Amount     int    `json:"amount"`
	Reason     string `json:"reason"`
}

type CardEffect struct {
	Kind                 string `json:"kind"`
	Amount               int    `json:"amount,omitempty"`
	SpaceIndex           *int   `json:"spaceIndex,omitempty"`
	CollectStartIfPassed *bool  `json:"collectStartIfPassed,omitempty"`
	TargetType           string `json:"targetType,omitempty"`
	RentMultiplier       int    `json:"rentMultiplier,omitempty"`
	Delta                int    `json:"delta,omitempty"`
	PerHouse             int    `json:"perHouse,omitempty"`
	PerHotel             int    `json:"perHotel,omitempty"`
}

type Action struct {
	Type              string `json:"type"`
	PlayerID          string `json:"-"`
	SpaceIndex        *int   `json:"spaceIndex,omitempty"`
	Amount            int    `json:"amount,omitempty"`
	TradeID           string `json:"tradeId,omitempty"`
	RecipientID       string `json:"recipientId,omitempty"`
	OfferCash         int    `json:"offerCash,omitempty"`
	OfferProperties   []int  `json:"offerProperties,omitempty"`
	OfferJailCards    int    `json:"offerJailCards,omitempty"`
	RequestCash       int    `json:"requestCash,omitempty"`
	RequestProperties []int  `json:"requestProperties,omitempty"`
	RequestJailCards  int    `json:"requestJailCards,omitempty"`
}

const (
	Roll           = "AWAITING_ROLL"
	Buy            = "AWAITING_BUY_DECISION"
	Bidding        = "AUCTION"
	DebtResolution = "DEBT_RESOLUTION"
	EndTurn        = "AWAITING_END_TURN"
	GameOver       = "GAME_OVER"
)
