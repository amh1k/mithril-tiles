package realtime

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"math/rand/v2"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/google/uuid"
	"mithrilTiles.abdulmoiz.net/internal/data"
)

var (
	simGames = flag.Int("sim.games", 400, "number of simulated games")
	simSeed  = flag.Uint64("sim.seed", 0, "simulate only the game with this seed")
)

// TestSimulatedGames plays random games with the real room code and timings on
// the virtual clock of synctest. People join, draw, guess, give the word away,
// lose their connection and leave, while the database fails. Afterwards the room,
// the players and the database must agree.
//
// A failure names its seed. Repeat it with
//
//	go test ./internal/realtime -run TestSimulatedGames -sim.seed=<seed> -count=20
//
// The seed fixes what people do and which saves fail, and when. It does not fix
// the order in which goroutines run or the choices of the room itself (drawer,
// revealed letters), so a failure that depends on those may need several runs.
func TestSimulatedGames(t *testing.T) {
	logger := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(io.Discard, nil)))
	t.Cleanup(func() { slog.SetDefault(logger) })

	var totals simTotals
	t.Run("games", func(t *testing.T) {
		first, last := uint64(1), uint64(*simGames)
		if *simSeed != 0 {
			first, last = *simSeed, *simSeed
		}
		for seed := first; seed <= last; seed++ {
			t.Run(fmt.Sprint(seed), func(t *testing.T) {
				t.Parallel()
				synctest.Test(t, func(t *testing.T) { simulate(t, seed, &totals) })
			})
		}
	})
	t.Logf("%s", &totals)
	if *simSeed == 0 && *simGames >= 100 {
		totals.requireVariety(t)
	}
}

// simTotals shows that the simulation reaches what it is meant to test.
type simTotals struct {
	virtual                                                         atomic.Int64
	started, completed, abandoned, rounds, points, faults, leakBait atomic.Int64
	reconnects, shutdowns, repeatedStarts, botPoints, slowClients   atomic.Int64
	leftOpen                                                        atomic.Int64
}

func (s *simTotals) String() string {
	return fmt.Sprintf(
		"%s of play: %d games started, %d completed, %d abandoned, %d left to the maintenance, %d rounds, %d scores (%d by bots), "+
			"%d failed saves, %d repeated starts, %d reconnects, %d slow clients, %d shutdowns, %d attempts to give the word away",
		time.Duration(s.virtual.Load()).Round(time.Minute), s.started.Load(), s.completed.Load(), s.abandoned.Load(), s.leftOpen.Load(),
		s.rounds.Load(), s.points.Load(), s.botPoints.Load(), s.faults.Load(), s.repeatedStarts.Load(),
		s.reconnects.Load(), s.slowClients.Load(), s.shutdowns.Load(), s.leakBait.Load(),
	)
}

func (s *simTotals) requireVariety(t *testing.T) {
	for name, count := range map[string]*atomic.Int64{
		"completed games": &s.completed, "abandoned games": &s.abandoned, "scores": &s.points, "bot scores": &s.botPoints,
		"failed saves": &s.faults, "repeated starts": &s.repeatedStarts, "reconnects": &s.reconnects,
		"slow clients": &s.slowClients, "shutdowns": &s.shutdowns, "attempts to give the word away": &s.leakBait,
	} {
		if count.Load() == 0 {
			t.Errorf("the simulation never produced any %s", name)
		}
	}
}

type simulation struct {
	t        *testing.T
	random   *rand.Rand // used by the script only
	totals   *simTotals
	database *simDatabase
	manager  *RoomManager
	room     *Room
	people   []*simPerson
	bots     []uuid.UUID
	start    time.Time
	shutDown bool
	requests sync.WaitGroup

	mu     sync.Mutex
	trace  []string
	failed bool
}

const simRoomCode = "SIMULATE"

func simulate(t *testing.T, seed uint64, totals *simTotals) {
	s := &simulation{t: t, random: rand.New(rand.NewPCG(seed, 0)), totals: totals, start: time.Now()}
	s.database = newSimDatabase(seed, seed%4 != 0, s.fail)
	s.manager = NewRoomManager(s.database)
	defer func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.failed {
			t.Logf("seed %d:\n%s", seed, strings.Join(s.trace, "\n"))
		}
	}()

	for i := range 2 + s.random.IntN(MaxPlayers) { // sometimes one more than fits
		s.people = append(s.people, &simPerson{sim: s, principal: guest(fmt.Sprintf("Person %d", i+1))})
	}
	room, err := s.manager.GetOrCreateRoom(simRoomCode, s.people[0].principal)
	if err != nil {
		t.Fatal(err)
	}
	s.room = room
	for _, person := range s.people[:2] {
		person.connect()
	}

	willShutDown := s.random.IntN(8) == 0
	steps := 40 + s.random.IntN(120)
	if s.random.IntN(4) == 0 {
		steps = 3 + s.random.IntN(20) // some give up soon, perhaps after a failed start
	}
	for step := range steps {
		time.Sleep(time.Duration(s.random.Int64N(int64(5 * time.Second))))
		if s.room.ctx.Err() != nil {
			break
		}
		if willShutDown && step == steps/2 {
			s.shutdown()
			break
		}
		s.act()
	}
	s.finish()
}

func (s *simulation) note(format string, args ...any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.trace = append(s.trace, fmt.Sprintf("%8.3fs ", time.Since(s.start).Seconds())+fmt.Sprintf(format, args...))
}

func (s *simulation) fail(format string, args ...any) {
	s.note("FAILED: "+format, args...)
	s.mu.Lock()
	s.failed = true
	s.mu.Unlock()
	s.t.Errorf(format, args...)
}

// act lets one random person do one random thing.
func (s *simulation) act() {
	person := s.people[s.random.IntN(len(s.people))]
	if person.gone {
		return
	}
	if person.connection == nil || person.connection.over() {
		if s.random.IntN(3) > 0 {
			person.connect()
		}
		return
	}
	word, drawing := person.sees()
	switch choice := s.random.IntN(100); {
	case choice < 4:
		person.disconnect(false)
	case choice < 6:
		person.disconnect(true)
		person.gone = s.random.IntN(2) == 0
	case choice < 8:
		person.connect() // a second tab replaces the first
	case choice < 10:
		person.connection.pause(time.Duration(s.random.Int64N(int64(20 * time.Second))))
	case word == "" && choice < 20:
		s.changeBots(person)
	case word == "" && choice < 60:
		s.startGame(person)
	case drawing && choice < 75, choice < 12:
		person.draw([]int{1, 5, 20, 20, 20, 300}[s.random.IntN(6)]) // the last one overflows a slow client
	case word != "" && choice < 35:
		person.guess(word)
	case word != "" && choice < 50:
		s.totals.leakBait.Add(1)
		person.chat([]string{
			"it is " + word, "I say: " + strings.ToUpper(word) + "!", "one two three four five six " + word,
			"/msg Person 1 " + word, "/msg Person 2 psst " + word,
		}[s.random.IntN(5)])
	default:
		person.chat([]string{"hello", "what is this?", "/players", "/history", "/msg Person 1 hi"}[s.random.IntN(5)])
	}
}

func (s *simulation) startGame(person *simPerson) {
	s.note("%s starts the game", person)
	id := person.principal.ID()
	s.requests.Go(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second) // like the API
		defer cancel()
		failedBefore := s.database.failures("StartGame")
		_, err := s.room.StartGame(ctx, GameStartRequest{RequestedBy: id, WordPackID: uuid.New()})
		s.note("start answered with %v", err)
		if errors.Is(err, errSimDatabase) && s.database.failures("StartGame") < failedBefore+2 {
			s.fail("the start was given up after a single failed save")
		}
		for _, expected := range []error{
			nil, ErrGameStartInProgress, ErrGameAlreadyStarted, ErrNotEnoughPlayers, ErrOnlyHostCanStart,
			ErrWordPackUnavailable, ErrRoomClosed, errSimDatabase, context.DeadlineExceeded,
		} {
			if errors.Is(err, expected) {
				return
			}
		}
		s.fail("start failed with an unexpected error: %v", err)
	})
}

func (s *simulation) changeBots(person *simPerson) {
	result := make(chan error, 1)
	if len(s.bots) > 0 && s.random.IntN(3) == 0 {
		_ = deliver(context.Background(), s.room, s.room.removeBot, RemoveBotCommand{RequestedBy: person.principal.ID(), BotID: s.bots[0], Result: result})
		s.bots = s.bots[1:]
		return
	}
	profile := data.BotProfile{
		ID: uuid.New(), Name: fmt.Sprintf("Bot %d", len(s.bots)+1), IsActive: true,
		Difficulty: []string{"easy", "normal", "hard"}[s.random.IntN(3)],
	}
	if deliver(context.Background(), s.room, s.room.addBot, AddBotCommand{RequestedBy: person.principal.ID(), Profile: profile, Result: result}) == nil {
		s.bots = append(s.bots, profile.ID)
	}
}

func (s *simulation) shutdown() {
	s.note("the server shuts down")
	s.totals.shutdowns.Add(1)
	s.shutDown = true
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	_ = s.manager.Shutdown(ctx)
	if s.room.ctx.Err() == nil {
		s.fail("the room survived the shutdown")
	}
}

// finish waits until everything has come to rest and compares what is left.
func (s *simulation) finish() {
	s.database.heal()
	if s.random.IntN(2) == 0 {
		s.note("everybody waits")
		time.Sleep(15 * time.Minute)
		s.room.mu.Lock()
		state := s.room.gameState
		s.room.mu.Unlock()
		if s.room.ctx.Err() == nil && state != GameStateIdle {
			s.fail("the game is stuck in state %q", state)
		}
	}
	s.note("everybody leaves")
	for _, person := range s.people {
		person.disconnect(true)
	}
	s.requests.Wait()
	time.Sleep(15 * time.Minute)
	synctest.Wait()

	if s.room.ctx.Err() == nil {
		s.fail("the room stayed open without people")
		s.room.close()
	}
	if _, err := s.manager.FindRoom(simRoomCode); !errors.Is(err, ErrRoomNotFound) && !s.shutDown {
		s.fail("the closed room can still be found")
	}
	s.checkDatabase()
	s.totals.virtual.Add(int64(time.Since(s.start)))
}

func (s *simulation) checkDatabase() {
	d := s.database
	d.mu.Lock()
	defer d.mu.Unlock()
	if len(d.games) > 1 {
		s.fail("one room saved %d games", len(d.games))
	}
	s.totals.faults.Add(int64(d.faults))
	if d.calls["StartGame"] > 1 && d.failedCalls["StartGame"] > 0 && len(d.games) > 0 {
		s.totals.repeatedStarts.Add(1)
	}
	for _, game := range d.games {
		s.totals.started.Add(1)
		s.totals.rounds.Add(int64(len(game.rounds)))
		// Only the maintenance can close a game that the room failed to abandon, or
		// that was saved after the room had given up.
		if game.status == "started" {
			s.totals.leftOpen.Add(1)
			if !d.lastFailed["AbandonGame"] && d.lateStarts == 0 {
				s.fail("a game was left open in the database")
			}
		}
		switch game.status {
		case "completed":
			s.totals.completed.Add(1)
		case "abandoned":
			s.totals.abandoned.Add(1)
		}
		for _, person := range s.people {
			told := person.told
			switch {
			case told == nil:
			case told.GameState == GameStateCompleted && game.status != "completed":
				s.fail("%s was told that the game is completed, but it is %s", person, game.status)
			case told.GameState == GameStateAbandoned && game.status == "completed" && d.failedCalls["EndGame"] == 0:
				s.fail("%s was told that the game is abandoned, but it is completed", person)
			case told.GameState == GameStateCompleted:
				for _, player := range told.Players {
					key := principalScoreKey{Type: data.PrincipalType(player.Type), ID: player.ID}
					if player.TotalScore != game.final[key] {
						s.fail("%s was shown %d points for %s, but %d were saved", person, player.TotalScore, player.DisplayName, game.final[key])
					}
				}
			}
		}
	}
}

// simPerson is someone who may connect more than once.
type simPerson struct {
	sim        *simulation
	principal  data.Principal
	connection *simConnection
	gone       bool          // never comes back
	told       *RoomSnapshot // last snapshot of a finished game
}

func (p *simPerson) String() string { return p.principal.DisplayName() }

// simConnection does what servePlayer does, without a network.
type simConnection struct {
	person  *simPerson
	player  *Player
	ctx     context.Context
	resume  chan time.Duration
	mu      sync.Mutex
	view    RoomSnapshot // latest snapshot received
	drawing int          // round whose word was received as the drawer
}

func (p *simPerson) connect() {
	s := p.sim
	ctx, cancel := context.WithCancel(context.Background())
	connection := &simConnection{person: p, ctx: ctx, resume: make(chan time.Duration, 100)}
	connection.player = &Player{
		Type: humanPlayer, Principal: p.principal, Outgoing: make(chan string, outgoingQueueSize),
		LastActive: time.Now(), cancel: cancel,
	}
	result := make(chan error, 1)
	if deliver(ctx, s.room, s.room.join, joinRequest{player: connection.player, result: result}) != nil {
		cancel()
		return
	}
	select {
	case err := <-result:
		if err != nil {
			s.note("%s could not join: %v", p, err)
			if !errors.Is(err, ErrRoomFull) && !errors.Is(err, ErrRoomClosed) {
				s.fail("joining failed with an unexpected error: %v", err)
			}
			cancel()
			return
		}
	case <-s.room.done:
		cancel()
		return
	}
	s.note("%s connects", p)
	if p.connection != nil {
		s.totals.reconnects.Add(1)
	}
	p.connection = connection
	go connection.run()
}

func (p *simPerson) disconnect(quit bool) {
	if p.connection == nil || p.connection.over() {
		return
	}
	p.sim.note("%s disconnects, quit: %t", p, quit)
	p.connection.player.quit.Store(quit)
	p.connection.player.cancelConnection()
}

// sees returns the word of the round this person watches, taken from the
// database, and whether they draw it.
func (p *simPerson) sees() (word string, drawing bool) {
	c := p.connection
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.view.RoundState != RoundStateStarted || c.view.Game == nil {
		return "", false
	}
	word, _ = p.sim.database.round(c.view.Game.ID, c.view.Game.RoundNumber)
	return word, c.view.Game.DrawerID == p.principal.ID()
}

func (p *simPerson) draw(strokes int) {
	p.sim.note("%s draws %d strokes", p, strokes)
	for i := range strokes {
		stroke := DrawStroke{ActorID: p.principal.ID(), FromX: float64(i) / 400, ToX: 0.5, ToY: 0.5, Color: "#000000", BrushSize: 0.01}
		if deliver(p.connection.ctx, p.sim.room, p.sim.room.drawStroke, stroke) != nil {
			return
		}
	}
}

func (p *simPerson) guess(word string) {
	text := []string{word, word, "wrong"}[p.sim.random.IntN(3)]
	p.sim.note("%s guesses %q", p, text)
	p.chat(text)
}

func (p *simPerson) chat(text string) {
	player, room := p.connection.player, p.sim.room
	if strings.HasPrefix(text, "/") {
		_ = handleCommand(p.connection.ctx, player, room, text)
		return
	}
	_ = deliver(context.WithoutCancel(p.connection.ctx), room, room.chat, ChatMessage{from: player, text: text})
}

func (c *simConnection) over() bool { return c.ctx.Err() != nil }

// pause makes the connection slow: nothing is read for a while.
func (c *simConnection) pause(duration time.Duration) {
	c.person.sim.note("%s does not read for %s", c.person, duration)
	c.person.sim.totals.slowClients.Add(1)
	c.resume <- duration
}

func (c *simConnection) run() {
	room := c.person.sim.room
	defer c.player.unregister(room)
	for {
		select {
		case <-c.ctx.Done():
			return
		case <-room.done:
			// The last messages were sent before the room closed.
			for len(c.player.Outgoing) > 0 {
				c.receive(<-c.player.Outgoing)
			}
			c.player.cancelConnection()
			return
		case duration := <-c.resume:
			time.Sleep(duration)
		case message := <-c.player.Outgoing:
			c.receive(message)
			if len(c.player.Outgoing) == 0 && c.player.needsCanvas.Load() {
				_ = deliver(c.ctx, room, room.skippedStrokes, c.player)
			}
		}
	}
}

// receive checks every message against what this person may know.
func (c *simConnection) receive(message string) {
	s, me := c.person.sim, c.person.principal.ID()
	if strings.HasPrefix(message, `{"type":"draw_stroke"`) || strings.HasPrefix(message, `{"type":"canvas_state"`) {
		return // most messages are drawings, and they contain numbers only
	}
	c.mu.Lock()
	defer c.mu.Unlock()

	var event struct {
		Type string          `json:"type"`
		Data json.RawMessage `json:"data"`
	}
	if strings.HasPrefix(message, "{") {
		if err := json.Unmarshal([]byte(message), &event); err != nil {
			s.fail("%s received invalid JSON: %s", c.person, message)
			return
		}
	}
	switch event.Type {
	case "room_snapshot":
		var next RoomSnapshot
		if err := json.Unmarshal(event.Data, &next); err != nil {
			s.fail("%s received an invalid snapshot: %v", c.person, err)
			return
		}
		c.checkSnapshot(next)
		c.view = next
	case "drawer_word":
		if c.view.Game == nil {
			s.fail("%s received a word without a game", c.person)
			return
		}
		if _, drawer := s.database.round(c.view.Game.ID, c.view.Game.RoundNumber); drawer != me {
			s.fail("%s received the word of round %d, which someone else draws", c.person, c.view.Game.RoundNumber)
		}
		return
	case "guess_result":
		s.totals.points.Add(1)
		if strings.Contains(message, `"display_name":"Bot`) {
			s.totals.botPoints.Add(1)
		}
	}

	if c.view.RoundState != RoundStateStarted || c.view.Game.DrawerID == me ||
		strings.Contains(message, "["+c.person.String()+"]:") { // what they wrote themselves
		return
	}
	word, _ := s.database.round(c.view.Game.ID, c.view.Game.RoundNumber)
	if word != "" && mentionsAnswer(message, word) {
		s.fail("%s was told the word %q during round %d: %s", c.person, word, c.view.Game.RoundNumber, message)
	}
}

func (c *simConnection) checkSnapshot(next RoomSnapshot) {
	s := c.person.sim
	order := map[GameState]int{
		"": 0, GameStateIdle: 1, GameStateStarting: 2, GameStateStarted: 3, GameStateEnding: 4, GameStateCompleted: 5, GameStateAbandoned: 5,
	}
	before, after := c.view.GameState, next.GameState
	startFailed := before == GameStateStarting && after == GameStateIdle
	if order[after] < order[before] && !startFailed || order[before] == 5 && after != before {
		s.fail("%s saw the game go from %q to %q", c.person, before, after)
	}
	if c.view.Game != nil && (next.Game == nil || next.Game.ID != c.view.Game.ID || next.Game.RoundNumber < c.view.Game.RoundNumber) {
		s.fail("%s saw the game go back from %+v to %+v", c.person, c.view.Game, next.Game)
	}
	if len(next.Players) > MaxPlayers {
		s.fail("%d players sit in the room", len(next.Players))
	}
	for _, player := range next.Players {
		if player.Score < 0 || player.TotalScore < player.Score {
			s.fail("%s has impossible scores: %d of %d", player.DisplayName, player.Score, player.TotalScore)
		}
	}
	if after == GameStateCompleted || after == GameStateAbandoned {
		c.person.told = &next
	}
}
