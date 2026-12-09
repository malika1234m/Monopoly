package game

import (
	"crypto/rand"
	_ "embed"
	"encoding/json"
	"math/big"
)

// ID serializes an absent owner or winner as null in existing snapshots.
type ID string

func (id ID) MarshalJSON() ([]byte, error) {
	if id == "" {
		return []byte("null"), nil
	}
	return json.Marshal(string(id))
}

type ColorGroup struct {
	Name    string `json:"name"`
	Hex     string `json:"hex"`
	TextHex string `json:"textHex"`
	Spaces  []int  `json:"spaces"`
}

type Token struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color"`
}

type Board struct {
	Spaces      []BoardSpace          `json:"spaces"`
	ColorGroups map[string]ColorGroup `json:"colorGroups"`
	Tokens      []Token               `json:"tokens"`
}

//go:embed board.json
var boardJSON []byte

var definitions struct {
	Board
	Classic Ruleset
	Quick   Ruleset
	Fortune []EventCard
	Civic   []EventCard
}

var cards map[string]EventCard

func init() {
	if err := json.Unmarshal(boardJSON, &definitions); err != nil {
		panic(err)
	}
	cards = make(map[string]EventCard, len(definitions.Fortune)+len(definitions.Civic))
	for _, deck := range [][]EventCard{definitions.Fortune, definitions.Civic} {
		for _, card := range deck {
			cards[card.ID] = card
		}
	}
}

// Metadata returns the public board contract; callers treat its definitions as read-only.
func Metadata() Board { return definitions.Board }

func Rules(preset string) Ruleset {
	if preset == "quick" {
		return definitions.Quick
	}
	return definitions.Classic
}

type RNG interface{ Intn(int) int }

type CryptoRNG struct{}

func (CryptoRNG) Intn(n int) int {
	value, err := rand.Int(rand.Reader, big.NewInt(int64(n)))
	if err != nil {
		panic(err)
	}
	return int(value.Int64())
}

func shuffledDeck(deck []EventCard, rng RNG) []string {
	ids := make([]string, len(deck))
	for i, card := range deck {
		ids[i] = card.ID
	}
	for i := len(ids) - 1; i > 0; i-- {
		j := rng.Intn(i + 1)
		ids[i], ids[j] = ids[j], ids[i]
	}
	return ids
}
