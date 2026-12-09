package matchmaking

import (
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/malika1234m/Monopoly/backend/internal/auth"
	"github.com/malika1234m/Monopoly/backend/internal/store"
)

type Region struct {
	Code      string   `json:"code"`
	Label     string   `json:"label"`
	Neighbors []string `json:"neighbors"`
}

var Regions = []Region{
	{"ap-south", "South Asia (Sri Lanka / India)", []string{"ap-east", "eu-west"}},
	{"ap-east", "East Asia & Oceania", []string{"ap-south", "us-west"}},
	{"eu-west", "Europe & Middle East", []string{"ap-south", "us-east"}},
	{"us-east", "North America East", []string{"us-west", "eu-west", "sa-east"}},
	{"us-west", "North America West", []string{"us-east", "ap-east"}},
	{"sa-east", "South America", []string{"us-east", "eu-west"}},
}

func ValidRegion(code string) bool {
	return slices.ContainsFunc(Regions, func(r Region) bool { return r.Code == code })
}

type Member struct {
	UserID      string `json:"userId"`
	Username    string `json:"username"`
	Avatar      string `json:"avatar"`
	Token       string `json:"token"`
	EloRating   int    `json:"eloRating"`
	GamesPlayed int    `json:"gamesPlayed"`
}

func UserMember(u store.User) Member {
	return Member{u.ID, u.Username, u.Avatar, u.PreferredToken, u.EloRating, u.GamesPlayed}
}

type Party struct {
	ID        string   `json:"partyId"`
	Code      string   `json:"code"`
	LeaderID  string   `json:"leaderId"`
	Region    string   `json:"region"`
	Mode      string   `json:"mode"`
	Members   []Member `json:"members"`
	InQueue   bool     `json:"inQueue"`
	CreatedAt int64    `json:"createdAt"`
}

type Ticket struct {
	ID         string   `json:"ticketId"`
	Mode       string   `json:"mode"`
	Region     string   `json:"region"`
	PartyID    string   `json:"partyId,omitempty"`
	Members    []Member `json:"members"`
	EnqueuedAt int64    `json:"enqueuedAt"`
	OfflineAt  int64    `json:"offlineAt,omitempty"`
}

type Lobby struct {
	Tickets []*Ticket `json:"tickets"`
	Parties []*Party  `json:"parties"`
}

func contains(members []Member, id string) bool {
	return slices.ContainsFunc(members, func(m Member) bool { return m.UserID == id })
}

func (l *Lobby) Party(id string) *Party {
	for _, p := range l.Parties {
		if contains(p.Members, id) {
			return p
		}
	}
	return nil
}

func (l *Lobby) Ticket(id string) *Ticket {
	for _, t := range l.Tickets {
		if contains(t.Members, id) {
			return t
		}
	}
	return nil
}

func (l *Lobby) Cancel(id string) []Member {
	t := l.Ticket(id)
	if t == nil {
		return nil
	}
	l.Tickets = slices.DeleteFunc(l.Tickets, func(next *Ticket) bool { return next == t })
	if p := l.Party(id); p != nil && p.ID == t.PartyID {
		p.InQueue = false
	}
	return t.Members
}

func (l *Lobby) Leave(id string) (*Party, []Member) {
	p := l.Party(id)
	if p == nil {
		return nil, nil
	}
	l.Cancel(id)
	p.Members = slices.DeleteFunc(p.Members, func(member Member) bool { return member.UserID == id })
	if p.LeaderID == id || len(p.Members) == 0 {
		l.Parties = slices.DeleteFunc(l.Parties, func(next *Party) bool { return next == p })
		return nil, p.Members
	}
	return p, p.Members
}

func (l *Lobby) Create(member Member, region, mode string, now time.Time) *Party {
	id := auth.ID("party")
	p := &Party{id, strings.ToUpper(id[6:14]), member.UserID, region, mode, []Member{member}, false, now.UnixMilli()}
	l.Parties = append(l.Parties, p)
	return p
}
func (l *Lobby) JoinParty(member Member, code string) (*Party, error) {
	if l.Party(member.UserID) != nil || l.Ticket(member.UserID) != nil {
		return nil, errors.New("leave your current party or queue first")
	}
	for _, p := range l.Parties {
		if p.Code == strings.ToUpper(strings.TrimSpace(code)) {
			if p.InQueue || len(p.Members) >= 4 {
				return nil, errors.New("this party is full or already searching")
			}
			p.Members = append(p.Members, member)
			return p, nil
		}
	}
	return nil, errors.New("party code not found")
}

func (l *Lobby) Queue(member Member, mode, region string, asParty bool, now time.Time) (*Ticket, error) {
	if mode != "online" && mode != "quick" {
		return nil, errors.New("invalid queue mode")
	}
	if !ValidRegion(region) {
		return nil, errors.New("invalid region")
	}
	if len(l.Tickets) >= 4096 {
		return nil, errors.New("the queue is at capacity")
	}
	t := &Ticket{ID: auth.ID("ticket"), Mode: mode, Region: region, Members: []Member{member}, EnqueuedAt: now.UnixMilli()}
	party := l.Party(member.UserID)
	if asParty {
		if party == nil || party.LeaderID != member.UserID || party.InQueue {
			return nil, errors.New("only the party leader may queue an idle party")
		}
		t.PartyID, t.Members = party.ID, party.Members
	} else if party != nil {
		return nil, errors.New("use the party queue or leave your party")
	}
	for _, m := range t.Members {
		if l.Ticket(m.UserID) != nil {
			return nil, errors.New("a player is already in the queue")
		}
	}
	l.Tickets = append(l.Tickets, t)
	if asParty {
		party.InQueue, party.Mode = true, mode
	}
	return t, nil
}

func (l *Lobby) Counts() map[string]int {
	counts := map[string]int{"online": 0, "quick": 0, "total": 0}
	for _, t := range l.Tickets {
		counts[t.Mode] += len(t.Members)
		counts["total"] += len(t.Members)
	}
	return counts
}

func stage(ms int64) string {
	if ms >= 30000 {
		return "global"
	}
	if ms >= 15000 {
		return "expanded"
	}
	return "regional"
}

func compatible(a, b *Ticket, now int64) bool {
	if a.Mode != b.Mode {
		return false
	}
	wait := stage(now - min(a.EnqueuedAt, b.EnqueuedAt))
	if wait == "global" {
		return true
	}
	if a.Region != b.Region {
		neighbor := false
		for _, r := range Regions {
			if r.Code == a.Region && slices.Contains(r.Neighbors, b.Region) || r.Code == b.Region && slices.Contains(r.Neighbors, a.Region) {
				neighbor = true
				break
			}
		}
		if wait != "expanded" || !neighbor {
			return false
		}
	}
	average := func(members []Member) (int, bool) {
		sum := 0
		for _, m := range members {
			if m.GamesPlayed < 3 {
				return 0, false
			}
			sum += m.EloRating
		}
		return sum / len(members), true
	}
	ratingA, ratedA := average(a.Members)
	ratingB, ratedB := average(b.Members)
	allowed := 200
	if wait == "expanded" {
		allowed = 450
	}
	return !ratedA || !ratedB || max(ratingA-ratingB, ratingB-ratingA) <= allowed
}

func (l *Lobby) group(anchor *Ticket, now int64) []*Ticket {
	if anchor.OfflineAt != 0 {
		return nil
	}
	matches := []*Ticket{anchor}
	seats, limit := len(anchor.Members), 8
	if anchor.Mode == "quick" {
		limit = 4
	}
	for _, candidate := range l.Tickets {
		if anchor != candidate && candidate.OfflineAt == 0 && seats+len(candidate.Members) <= limit && compatible(anchor, candidate, now) {
			matches = append(matches, candidate)
			seats += len(candidate.Members)
			if seats == limit {
				break
			}
		}
	}
	return matches
}

func (l *Lobby) Status(user string, now time.Time) map[string]any {
	status := map[string]any{"inQueue": false, "playersFound": 0, "targetPlayers": 4, "waitStage": "regional", "elapsedSec": 0, "status": "idle"}
	t := l.Ticket(user)
	if t == nil {
		return status
	}
	elapsed := max(int64(0), now.UnixMilli()-t.EnqueuedAt)
	count := 0
	for _, candidate := range l.group(t, now.UnixMilli()) {
		count += len(candidate.Members)
	}
	status["inQueue"], status["playersFound"], status["waitStage"], status["elapsedSec"], status["status"] = true, count, stage(elapsed), elapsed/1000, "searching"
	status["ticketId"], status["mode"], status["region"] = t.ID, t.Mode, t.Region
	if t.PartyID != "" {
		status["partyId"] = t.PartyID
	}
	return status
}

func (l *Lobby) Ready(now time.Time, quick, online time.Duration) []*Ticket {
	for _, anchor := range l.Tickets {
		matches := l.group(anchor, now.UnixMilli())
		n := 0
		for _, t := range matches {
			n += len(t.Members)
		}
		wait := online
		if anchor.Mode == "quick" {
			wait = quick
		}
		if len(matches) == 1 && anchor.PartyID != "" {
			wait *= 2
		}
		if n >= 4 || (n >= 2 && now.Sub(time.UnixMilli(anchor.EnqueuedAt)) >= wait) {
			return matches
		}
	}
	return nil
}
