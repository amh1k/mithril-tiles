package realtime

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"sync"
	"time"

	"github.com/google/uuid"
	"mithrilTiles.abdulmoiz.net/internal/data"
)

// simDatabase follows the rules of the real game lifecycle in cmd/api, and
// fails in the ways a database behind a network does. It reports requests that
// a correct room never makes.
type simDatabase struct {
	seed   uint64
	report func(format string, args ...any)

	mu          sync.Mutex
	faulty      bool
	outageUntil time.Time
	calls       map[string]int
	games       map[uuid.UUID]*simGame
	faults      int
	late        bool // the running save is a commit that nobody waits for anymore
	lateStarts  int  // starts that were saved that way
	failedCalls map[string]int
	lastFailed  map[string]bool // whether the latest call of a method failed
}

type simGame struct {
	id           uuid.UUID
	roomCode     string
	status       string
	participants map[principalScoreKey]bool
	rounds       []*simRound
	final        map[principalScoreKey]int
}

type simRound struct {
	word      string
	drawer    principalScoreKey
	completed bool
	scores    map[principalScoreKey]int
}

type simFault int

const (
	simNoFault   simFault = iota
	simRefused            // the save does not happen
	simLostReply          // the save happens, but the room gets an error
	simSlow               // the reply takes seconds, perhaps too many
	simOutage             // nothing is saved for a while
	simPanic
)

var errSimDatabase = errors.New("simulated database failure")

func newSimDatabase(seed uint64, faulty bool, report func(string, ...any)) *simDatabase {
	return &simDatabase{
		seed: seed, faulty: faulty, report: report,
		calls: map[string]int{}, games: map[uuid.UUID]*simGame{}, failedCalls: map[string]int{}, lastFailed: map[string]bool{},
	}
}

// random depends only on the seed and the number of the call, so that a repeated
// run meets the same faults even if its goroutines take turns differently.
func (d *simDatabase) random(method string, call int) *rand.Rand {
	stream := uint64(call)
	for _, character := range method {
		stream = stream*1_000_003 + uint64(character)
	}
	return rand.New(rand.NewPCG(d.seed, stream))
}

// call runs save the way an unreliable connection would.
func (d *simDatabase) call(ctx context.Context, method string, save func(*rand.Rand) error) error {
	d.mu.Lock()
	d.calls[method]++
	random := d.random(method, d.calls[method])
	fault := simNoFault
	if d.faulty {
		switch chance := random.Float64(); {
		case time.Now().Before(d.outageUntil):
			fault = simRefused
		case chance < 0.06:
			fault = simRefused
		case chance < 0.13:
			fault = simLostReply
		case chance < 0.18:
			fault = simSlow
		case chance < 0.195:
			fault = simOutage
		case chance < 0.198:
			fault = simPanic
		}
	}
	if fault != simNoFault {
		d.faults++
	}
	if fault == simOutage {
		d.outageUntil = time.Now().Add(time.Duration(random.Int64N(int64(40 * time.Second))))
	}
	d.mu.Unlock()

	err := d.run(ctx, method, fault, random, save)
	d.mu.Lock()
	defer d.mu.Unlock()
	d.lastFailed[method] = err != nil
	if err != nil {
		d.failedCalls[method]++
	}
	return err
}

func (d *simDatabase) run(ctx context.Context, method string, fault simFault, random *rand.Rand, save func(*rand.Rand) error) error {
	locked := func() error {
		d.mu.Lock()
		defer d.mu.Unlock()
		return save(random)
	}
	latency := time.Duration(1+random.IntN(30)) * time.Millisecond
	switch fault {
	case simRefused, simOutage:
		return errSimDatabase
	case simLostReply:
		if err := locked(); err != nil {
			return err
		}
		return errSimDatabase
	case simPanic:
		d.mu.Lock()
		d.failedCalls[method]++
		d.lastFailed[method] = true
		d.mu.Unlock()
		panic("simulated panic in " + method)
	case simSlow:
		latency = time.Duration(random.Int64N(int64(5 * time.Second)))
	}
	timer := time.NewTimer(latency)
	defer timer.Stop()
	select {
	case <-timer.C:
		return locked()
	case <-ctx.Done():
	}
	if random.IntN(2) == 0 { // the database did not notice that nobody waits
		rest := time.Duration(random.Int64N(int64(2 * time.Second)))
		time.AfterFunc(rest, func() {
			d.mu.Lock()
			defer d.mu.Unlock()
			d.late = true
			if err := save(random); err == nil && method == "StartGame" {
				d.lateStarts++
			}
			d.late = false
		})
	}
	return ctx.Err()
}

func (d *simDatabase) StartGame(ctx context.Context, request GamePersistenceRequest) (*GamePersistenceResult, error) {
	var result *GamePersistenceResult
	err := d.call(ctx, "StartGame", func(random *rand.Rand) error {
		if random.IntN(20) == 0 {
			return ErrWordPackUnavailable
		}
		for _, game := range d.games {
			switch {
			case game.id == request.GameID && game.status != "started":
				return fmt.Errorf("game %s exists already", game.id)
			case game.id != request.GameID && game.roomCode == request.RoomCode && game.status == "started":
				return ErrRoomCodeUsed
			}
		}
		if saved := d.games[request.GameID]; saved != nil {
			if d.late { // its game was inserted before the newer one, so only one can stay
				return fmt.Errorf("game %s exists already", saved.id)
			}
			if len(saved.rounds) != 1 || saved.rounds[0].completed {
				d.report("a start replaced a game that was already played")
			}
		}
		game := &simGame{id: request.GameID, roomCode: request.RoomCode, status: "started", participants: map[principalScoreKey]bool{}}
		for _, principal := range request.Participants {
			game.participants[newPrincipalScoreKey(principal)] = true
		}
		if len(game.participants) < minPlayers || len(game.participants) != len(request.Participants) {
			d.report("a game started with participants %v", request.Participants)
		}
		round := d.addRound(game, request.Drawer, random)
		d.games[game.id] = game
		result = &GamePersistenceResult{
			Game:          &data.Game{ID: game.id, RoomCode: game.roomCode, WordPackID: request.WordPackID},
			Round:         &data.GameRound{RoundNumber: 1},
			Word:          round.word,
			BotVocabulary: []string{round.word, "unrelated"},
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

func (d *simDatabase) addRound(game *simGame, drawer data.Principal, random *rand.Rand) *simRound {
	round := &simRound{word: simWord(random), drawer: newPrincipalScoreKey(drawer)}
	if !game.participants[round.drawer] {
		d.report("the drawer of round %d does not take part", len(game.rounds)+1)
	}
	game.rounds = append(game.rounds, round)
	return round
}

// simWord makes up words that nothing else in a room contains by chance.
func simWord(random *rand.Rand) string {
	word := []byte("zq")
	for range 3 + random.IntN(6) {
		word = append(word, byte('a'+random.IntN(26)))
	}
	if random.IntN(4) == 0 {
		word = append(word, " qz"...)
	}
	return string(word)
}

func (d *simDatabase) game(id uuid.UUID, roomCode string) (*simGame, error) {
	game := d.games[id]
	if game == nil || game.roomCode != roomCode {
		return nil, fmt.Errorf("%w: unknown game", ErrSaveNotRetryable)
	}
	return game, nil
}

func (d *simDatabase) StartRound(ctx context.Context, request RoundStartRequest) (*RoundStartResult, error) {
	var result *RoundStartResult
	err := d.call(ctx, "StartRound", func(random *rand.Rand) error {
		game, err := d.game(request.GameID, request.RoomCode)
		if err != nil {
			return err
		}
		if game.status != "started" {
			return fmt.Errorf("%w: game is %s", ErrSaveNotRetryable, game.status)
		}
		if len(game.rounds) >= request.RoundNumber {
			result = &RoundStartResult{Word: game.rounds[request.RoundNumber-1].word}
			return nil
		}
		if len(game.rounds) != request.RoundNumber-1 || !game.rounds[len(game.rounds)-1].completed {
			d.report("round %d started after %d rounds, or before the last one ended", request.RoundNumber, len(game.rounds))
		}
		for _, principal := range request.Participants {
			game.participants[newPrincipalScoreKey(principal)] = true
		}
		result = &RoundStartResult{Word: d.addRound(game, request.Drawer, random).word}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

func (d *simDatabase) EndRound(ctx context.Context, request RoundEndRequest) error {
	return d.call(ctx, "EndRound", func(*rand.Rand) error {
		game, err := d.game(request.GameID, request.RoomCode)
		if err != nil {
			return err
		}
		if len(game.rounds) < request.RoundNumber {
			d.report("round %d ended without having started", request.RoundNumber)
			return ErrSaveNotRetryable
		}
		round := game.rounds[request.RoundNumber-1]
		scores := map[principalScoreKey]int{}
		for _, score := range request.Scores {
			key := newPrincipalScoreKey(score.Principal)
			scores[key] += score.Points
			if !game.participants[key] || score.Points < 0 || score.IsDrawer != (key == round.drawer) {
				d.report("round %d has an impossible score: %+v", request.RoundNumber, score)
			}
		}
		if round.completed {
			if !sameScores(round.scores, scores) {
				d.report("round %d was saved again with other scores", request.RoundNumber)
			}
			return nil
		}
		if game.status != "started" {
			return fmt.Errorf("%w: game is %s", ErrSaveNotRetryable, game.status)
		}
		round.completed, round.scores = true, scores
		return nil
	})
}

func (d *simDatabase) EndGame(ctx context.Context, request GameEndRequest) (*GameEndResult, error) {
	err := d.call(ctx, "EndGame", func(*rand.Rand) error {
		game, err := d.game(request.GameID, request.RoomCode)
		if err != nil {
			return err
		}
		final, sums := map[principalScoreKey]int{}, map[principalScoreKey]int{}
		for _, score := range request.Scores {
			final[newPrincipalScoreKey(score.Principal)] = score.Points
		}
		for number, round := range game.rounds {
			if !round.completed {
				d.report("the game ended before round %d was saved", number+1)
			}
			for key, points := range round.scores {
				sums[key] += points
			}
		}
		if !sameScores(final, sums) || len(final) != len(request.Scores) {
			d.report("final scores %v are not the sum of the rounds %v", final, sums)
		}
		switch game.status {
		case "started":
			game.status, game.final = "completed", final
		case "abandoned":
			return fmt.Errorf("%w: game is abandoned", ErrSaveNotRetryable)
		}
		return nil
	})
	return &GameEndResult{GameID: request.GameID}, err
}

func (d *simDatabase) AbandonGame(ctx context.Context, request GameAbandonRequest) error {
	return d.call(ctx, "AbandonGame", func(*rand.Rand) error {
		if game := d.games[request.GameID]; game != nil && game.status == "started" {
			game.status = "abandoned"
		}
		return nil
	})
}

// sameScores ignores participants without points.
func sameScores(a, b map[principalScoreKey]int) bool {
	for key := range a {
		if a[key] != b[key] {
			return false
		}
	}
	for key := range b {
		if a[key] != b[key] {
			return false
		}
	}
	return true
}

// round returns the word and drawer of a round as saved.
func (d *simDatabase) round(gameID uuid.UUID, number int) (word string, drawer uuid.UUID) {
	d.mu.Lock()
	defer d.mu.Unlock()
	game := d.games[gameID]
	if game == nil || number < 1 || len(game.rounds) < number {
		return "", uuid.Nil
	}
	return game.rounds[number-1].word, game.rounds[number-1].drawer.ID
}

func (d *simDatabase) heal() {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.faulty = false
}

func (d *simDatabase) failures(method string) int {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.failedCalls[method]
}
