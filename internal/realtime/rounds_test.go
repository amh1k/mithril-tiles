package realtime

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"mithrilTiles.abdulmoiz.net/internal/data"
)

var (
	errDatabaseDown = errors.New("database is down")
	errReplyLost    = errors.New("connection lost before the reply")
)

// fakeLifecycle records what a room saves. A hook may fail a call; it receives
// the number of the call, counted per method from 1.
type fakeLifecycle struct {
	onStartGame  func(call int) error
	startReply   func(call int) error // an error loses the reply of a saved start
	onStartRound func(call int) error
	onEndRound   func(call int) error
	onEndGame    func(call int) error

	mu          sync.Mutex
	calls       map[string]int
	startGames  []GamePersistenceRequest
	startRounds []RoundStartRequest
	endRounds   []RoundEndRequest
	endGames    []GameEndRequest
	abandoned   []GameAbandonRequest
}

func (f *fakeLifecycle) record(method string, hook func(int) error, save func()) error {
	f.mu.Lock()
	if f.calls == nil {
		f.calls = make(map[string]int)
	}
	f.calls[method]++
	call := f.calls[method]
	f.mu.Unlock()
	if hook != nil {
		if err := hook(call); err != nil {
			return err
		}
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	save()
	return nil
}

func (f *fakeLifecycle) StartGame(ctx context.Context, request GamePersistenceRequest) (*GamePersistenceResult, error) {
	err := f.record("StartGame", f.onStartGame, func() { f.startGames = append(f.startGames, request) })
	if err != nil {
		return nil, err
	}
	if f.startReply != nil {
		f.mu.Lock()
		call := f.calls["StartGame"]
		f.mu.Unlock()
		if err := f.startReply(call); err != nil {
			return nil, err
		}
	}
	return &GamePersistenceResult{
		Game:  &data.Game{ID: request.GameID, RoomCode: request.RoomCode, WordPackID: request.WordPackID},
		Round: &data.GameRound{RoundNumber: 1},
		Word:  "castle",
	}, ctx.Err()
}

func (f *fakeLifecycle) StartRound(_ context.Context, request RoundStartRequest) (*RoundStartResult, error) {
	err := f.record("StartRound", f.onStartRound, func() { f.startRounds = append(f.startRounds, request) })
	if err != nil {
		return nil, err
	}
	return &RoundStartResult{Word: "castle", StartedAt: time.Now()}, nil
}

func (f *fakeLifecycle) EndRound(_ context.Context, request RoundEndRequest) error {
	return f.record("EndRound", f.onEndRound, func() { f.endRounds = append(f.endRounds, request) })
}

func (f *fakeLifecycle) EndGame(_ context.Context, request GameEndRequest) (*GameEndResult, error) {
	err := f.record("EndGame", f.onEndGame, func() { f.endGames = append(f.endGames, request) })
	return &GameEndResult{GameID: request.GameID}, err
}

func (f *fakeLifecycle) AbandonGame(_ context.Context, request GameAbandonRequest) error {
	return f.record("AbandonGame", nil, func() { f.abandoned = append(f.abandoned, request) })
}

func (f *fakeLifecycle) read(check func() bool) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return check()
}

func fastSettings() RoomSettings {
	return RoomSettings{
		RoundDuration:      150 * time.Millisecond,
		InterRoundPause:    10 * time.Millisecond,
		HintTimes:          []time.Duration{20 * time.Millisecond, 40 * time.Millisecond, 60 * time.Millisecond},
		ReconnectGrace:     100 * time.Millisecond,
		FinishedRoomLinger: 200 * time.Millisecond,
		SaveRetry: RetryPolicy{
			MaxAttempts: 3, AttemptTimeout: time.Second,
			InitialBackoff: time.Millisecond, MaxBackoff: time.Millisecond,
		},
	}.withDefaults()
}

// untimedSettings are for tests that make guesses or players leave during a round:
// a slow machine must not end the round or show hints before the test is ready.
// The test ends each round with finishRound.
func untimedSettings() RoomSettings {
	settings := fastSettings()
	settings.RoundDuration = time.Hour
	settings.HintTimes = []time.Duration{time.Hour}
	return settings
}

// finishRound does what the round timer would do.
func (r *Room) finishRound(number int) {
	r.goSafe("round end", func() { r.endRound(number) })
}

func newRunningRoom(t *testing.T, lifecycle GameLifecycle, settings RoomSettings) *Room {
	t.Helper()
	room, err := NewRoom("FLOW0001", lifecycle, func(string) {})
	if err != nil {
		t.Fatal(err)
	}
	room.settings = settings
	go room.Run()
	t.Cleanup(room.close)
	return room
}

func guest(name string) data.Principal {
	return *data.NewGuestPrincipal(&data.GuestSession{ID: uuid.New(), DisplayName: name})
}

func join(t *testing.T, room *Room, principal data.Principal) *Player {
	t.Helper()
	player := &Player{Type: humanPlayer, Principal: principal, Outgoing: make(chan string, 1000)}
	if err := tryJoin(room, player); err != nil {
		t.Fatal(err)
	}
	return player
}

func tryJoin(room *Room, player *Player) error {
	result := make(chan error, 1)
	room.join <- joinRequest{player: player, result: result}
	return <-result
}

func addBot(t *testing.T, room *Room, host data.Principal, name string) uuid.UUID {
	t.Helper()
	profile := data.BotProfile{ID: uuid.New(), Name: name, IsActive: true}
	result := make(chan error, 1)
	room.addBot <- AddBotCommand{RequestedBy: host.ID(), Profile: profile, Result: result}
	if err := <-result; err != nil {
		t.Fatal(err)
	}
	return profile.ID
}

func startGame(room *Room, host data.Principal) error {
	_, err := room.StartGame(context.Background(), GameStartRequest{RequestedBy: host.ID(), WordPackID: uuid.New()})
	return err
}

func eventually(t *testing.T, what string, condition func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !condition() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting until %s", what)
		}
		time.Sleep(time.Millisecond)
	}
}

func (r *Room) inspect(check func() bool) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return check()
}

func waitForRound(t *testing.T, room *Room, number int) {
	t.Helper()
	eventually(t, "the round is live", func() bool {
		return room.inspect(func() bool {
			return room.RoundState == RoundStateStarted && room.currentRoundNo == number
		})
	})
}

func waitForState(t *testing.T, room *Room, state GameState) {
	t.Helper()
	eventually(t, "the game is "+string(state), func() bool {
		return room.inspect(func() bool { return room.gameState == state })
	})
}

// guess returns once the room has judged the guess.
func (r *Room) guess(t *testing.T, principal data.Principal, text string) {
	t.Helper()
	r.mu.Lock()
	handled := make(chan struct{})
	command := SubmitGuessCommand{ParticipantID: principal.ID(), Text: text, GameID: r.gameID, RoundNo: r.currentRoundNo, handled: handled}
	r.mu.Unlock()
	if err := r.SubmitGuess(context.Background(), command); err != nil {
		t.Fatal(err)
	}
	select {
	case <-handled:
	case <-r.done:
		t.Fatal("the room closed before the guess was judged")
	}
}

// roles returns the current drawer first, then the other principal.
func roles(room *Room, a, b data.Principal) (drawer, guesser data.Principal) {
	room.mu.Lock()
	defer room.mu.Unlock()
	if room.currentDrawer.Principal.ID() == a.ID() {
		return a, b
	}
	return b, a
}

func pointsOf(scores []PlayerFinalScore, principal data.Principal) (int, bool) {
	for _, score := range scores {
		if score.Principal.ID() == principal.ID() {
			return score.Points, true
		}
	}
	return 0, false
}

// lastSnapshot drains the queue and returns the most recent snapshot in it.
func lastSnapshot(t *testing.T, player *Player) RoomSnapshot {
	t.Helper()
	var latest string
	for {
		select {
		case message := <-player.Outgoing:
			if strings.Contains(message, `"type":"room_snapshot"`) {
				latest = message
			}
			continue
		default:
		}
		break
	}
	if latest == "" {
		t.Fatal("player received no snapshot")
	}
	var payload struct {
		Data RoomSnapshot `json:"data"`
	}
	if err := json.Unmarshal([]byte(latest), &payload); err != nil {
		t.Fatal(err)
	}
	return payload.Data
}

func TestFailedStartReturnsToLobbyAndCanBeRepeated(t *testing.T) {
	lifecycle := &fakeLifecycle{onStartGame: func(call int) error {
		if call <= 4 { // more often than there are players to draw
			return ErrWordPackUnavailable
		}
		return nil
	}}
	room := newRunningRoom(t, lifecycle, fastSettings())
	host := guest("Host")
	hostPlayer := join(t, room, host)
	join(t, room, guest("Other"))

	for range 4 {
		if err := startGame(room, host); !errors.Is(err, ErrWordPackUnavailable) {
			t.Fatalf("expected the start to fail, got %v", err)
		}
		if snapshot := lastSnapshot(t, hostPlayer); snapshot.GameState != GameStateIdle {
			t.Fatalf("expected an idle snapshot, got %q", snapshot.GameState)
		}
	}
	if err := startGame(room, host); err != nil {
		t.Fatalf("expected the start to work after failures, got %v", err)
	}
}

func TestStartIsRepeatedForTheSameGameWhenItsReplyIsLost(t *testing.T) {
	lifecycle := &fakeLifecycle{startReply: func(call int) error {
		if call == 1 {
			return errReplyLost
		}
		return nil
	}}
	room := newRunningRoom(t, lifecycle, untimedSettings())
	host := guest("Host")
	join(t, room, host)
	join(t, room, guest("Other"))

	if err := startGame(room, host); err != nil {
		t.Fatalf("expected the start to be repeated, got %v", err)
	}
	waitForRound(t, room, 1)
	saved := lifecycle.startGames
	if len(saved) != 2 || saved[0].GameID == uuid.Nil || saved[0].GameID != saved[1].GameID {
		t.Fatalf("expected two saves of one game, got %+v", saved)
	}
	if !room.inspect(func() bool { return room.gameID == saved[0].GameID }) {
		t.Fatal("the room plays another game than the saved one")
	}
}

func TestStartWithUnknownOutcomeCanBeRepeatedOrIsAbandoned(t *testing.T) {
	settings := untimedSettings()
	settings.EmptyRoomGrace = 10 * time.Millisecond
	for name, startsAgain := range map[string]bool{"repeated": true, "abandoned": false} {
		t.Run(name, func(t *testing.T) {
			var reachable atomic.Bool
			lifecycle := &fakeLifecycle{startReply: func(int) error {
				if reachable.Load() {
					return nil
				}
				return errReplyLost
			}}
			room := newRunningRoom(t, lifecycle, settings)
			host, other := guest("Host"), guest("Other")
			hostPlayer, otherPlayer := join(t, room, host), join(t, room, other)

			if err := startGame(room, host); !errors.Is(err, errReplyLost) {
				t.Fatalf("expected the lost reply, got %v", err)
			}
			waitForState(t, room, GameStateIdle)
			reachable.Store(true)

			if startsAgain {
				if err := startGame(room, host); err != nil {
					t.Fatal(err)
				}
				for _, saved := range lifecycle.startGames {
					if saved.GameID != lifecycle.startGames[0].GameID {
						t.Fatal("the room saved a second game")
					}
				}
				return
			}
			removeForGood(room, hostPlayer)
			removeForGood(room, otherPlayer)
			eventually(t, "the saved game is abandoned", func() bool {
				return lifecycle.read(func() bool {
					return len(lifecycle.abandoned) == 1 && lifecycle.abandoned[0].GameID == lifecycle.startGames[0].GameID
				})
			})
		})
	}
}

func TestStartSurvivesCanceledRequest(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	lifecycle := &fakeLifecycle{onStartGame: func(int) error { cancel(); return nil }}
	room := newRunningRoom(t, lifecycle, fastSettings())
	host := guest("Host")
	join(t, room, host)
	join(t, room, guest("Other"))

	_, _ = room.StartGame(ctx, GameStartRequest{RequestedBy: host.ID(), WordPackID: uuid.New()})
	waitForRound(t, room, 1)
}

func TestScoresAreShownAndSavedConsistently(t *testing.T) {
	lifecycle := &fakeLifecycle{}
	room := newRunningRoom(t, lifecycle, untimedSettings())
	host, other := guest("Host"), guest("Other")
	hostPlayer := join(t, room, host)
	join(t, room, other)
	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}

	drawer, guesser := roles(room, host, other)
	room.guess(t, drawer, "castle") // must not count
	room.guess(t, guesser, "castle")
	room.guess(t, guesser, "castle") // must not count twice
	for _, player := range lastSnapshot(t, hostPlayer).Players {
		want := 0
		if player.ID == guesser.ID() {
			want = 5
		}
		if player.Score != want || player.TotalScore != want {
			t.Fatalf("snapshot shows score %d and total %d, want %d", player.Score, player.TotalScore, want)
		}
	}

	room.finishRound(1)
	waitForRound(t, room, 2)
	for _, player := range lastSnapshot(t, hostPlayer).Players {
		want := map[uuid.UUID]int{drawer.ID(): 2, guesser.ID(): 5}[player.ID]
		if player.Score != 0 || player.TotalScore != want {
			t.Fatalf("round 2 shows score %d and total %d, want 0 and %d", player.Score, player.TotalScore, want)
		}
	}

	room.finishRound(2)
	waitForState(t, room, GameStateCompleted)
	lifecycle.mu.Lock()
	defer lifecycle.mu.Unlock()
	if len(lifecycle.startRounds) != 1 || newPrincipalScoreKey(lifecycle.startRounds[0].Drawer) != newPrincipalScoreKey(guesser) {
		t.Fatalf("expected the other player to draw in round 2: %+v", lifecycle.startRounds)
	}
	totals := map[uuid.UUID]int{}
	for i, round := range lifecycle.endRounds {
		if round.RoundNumber != i+1 {
			t.Fatalf("round %d was saved with number %d", i+1, round.RoundNumber)
		}
		for _, score := range round.Scores {
			totals[score.Principal.ID()] += score.Points
			if i == 0 && score.IsDrawer != (score.Principal.ID() == drawer.ID()) {
				t.Errorf("drawer flag of %s is %t", score.Principal.DisplayName(), score.IsDrawer)
			}
		}
	}
	for _, score := range lifecycle.endGames[0].Scores {
		if totals[score.Principal.ID()] != score.Points {
			t.Fatalf("final score %d differs from saved rounds %d", score.Points, totals[score.Principal.ID()])
		}
	}
}

func TestRoundSavesAreRetriedWithoutRepeatingTheDrawerBonus(t *testing.T) {
	failTwice := func(call int) error {
		if call <= 2 {
			return errDatabaseDown
		}
		return nil
	}
	lifecycle := &fakeLifecycle{onEndRound: failTwice, onStartRound: failTwice, onEndGame: failTwice}
	room := newRunningRoom(t, lifecycle, untimedSettings())
	host, other := guest("Host"), guest("Other")
	join(t, room, host)
	join(t, room, other)
	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	drawer, guesser := roles(room, host, other)
	room.guess(t, guesser, "castle")
	room.finishRound(1)
	waitForRound(t, room, 2)
	room.finishRound(2)

	waitForState(t, room, GameStateCompleted)
	if points, _ := pointsOf(lifecycle.endGames[0].Scores, drawer); points != 2 {
		t.Fatalf("expected one drawer bonus of 2, got %d", points)
	}
}

func TestGuessDuringRoundSaveDoesNotCount(t *testing.T) {
	saving, release := make(chan struct{}), make(chan struct{})
	lifecycle := &fakeLifecycle{onEndRound: func(call int) error {
		if call == 1 {
			close(saving)
			<-release
		}
		return nil
	}}
	room := newRunningRoom(t, lifecycle, fastSettings())
	host, other := guest("Host"), guest("Other")
	join(t, room, host)
	join(t, room, other)
	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	_, guesser := roles(room, host, other)
	<-saving
	room.guess(t, guesser, "castle")
	close(release)

	waitForState(t, room, GameStateCompleted)
	if points, _ := pointsOf(lifecycle.endGames[0].Scores, guesser); points != 0 {
		t.Fatalf("a guess after the round closed earned %d points", points)
	}
}

func TestGameIsAbandonedWhenARoundCannotBeSaved(t *testing.T) {
	alwaysDown := func(int) error { return errDatabaseDown }
	for name, lifecycle := range map[string]*fakeLifecycle{
		"round end":   {onEndRound: alwaysDown},
		"round start": {onStartRound: alwaysDown},
		"game end":    {onEndGame: alwaysDown},
	} {
		t.Run(name, func(t *testing.T) {
			room := newRunningRoom(t, lifecycle, fastSettings())
			host := guest("Host")
			player := join(t, room, host)
			join(t, room, guest("Other"))
			if err := startGame(room, host); err != nil {
				t.Fatal(err)
			}
			waitForState(t, room, GameStateAbandoned)
			waitForMessage(t, player.Outgoing, abandonedSaveFailed)
			select {
			case <-room.done:
			case <-time.After(5 * time.Second):
				t.Fatal("abandoned room was not freed")
			}
			if !lifecycle.read(func() bool { return len(lifecycle.abandoned) == 1 }) {
				t.Fatal("saved game was not marked abandoned")
			}
		})
	}
}

func TestFinalScoresContainOnlyRecordedParticipants(t *testing.T) {
	lifecycle := &fakeLifecycle{}
	room := newRunningRoom(t, lifecycle, untimedSettings())
	host, other, lobbyLeaver, passerby, lateJoiner := guest("Host"), guest("Other"), guest("Leaver"), guest("Passerby"), guest("Late")
	hostPlayer := join(t, room, host)
	join(t, room, other)

	removeForGood(room, join(t, room, lobbyLeaver))
	botID := addBot(t, room, host, "Removed Bot")
	result := make(chan error, 1)
	room.removeBot <- RemoveBotCommand{RequestedBy: host.ID(), BotID: botID, Result: result}
	if err := <-result; err != nil {
		t.Fatal(err)
	}

	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	removeForGood(room, join(t, room, passerby))
	room.finishRound(1)
	waitForRound(t, room, totalRounds)
	latePlayer := join(t, room, lateJoiner)
	received(latePlayer)
	received(hostPlayer)
	room.guess(t, lateJoiner, "castle") // recorded participants only
	// The announcement of the round may arrive just before the answer.
	if got := received(latePlayer); !strings.HasSuffix(got, "Wrong Guess") || strings.Contains(got, "guess_result") {
		t.Fatalf("a correct guess of a spectator was answered with %q", got)
	}
	if strings.Contains(received(hostPlayer), "guess_result") ||
		room.inspect(func() bool { return room.correctGuesses != 0 || room.scores[newPrincipalScoreKey(lateJoiner)] != 0 }) {
		t.Fatal("a spectator scored")
	}

	room.finishRound(totalRounds)
	waitForState(t, room, GameStateCompleted)
	scores := lifecycle.endGames[0].Scores
	if len(scores) != 2 {
		t.Fatalf("expected the 2 recorded participants, got %d scores", len(scores))
	}
	for _, principal := range []data.Principal{host, other} {
		if _, found := pointsOf(scores, principal); !found {
			t.Fatalf("%s has no final score", principal.DisplayName())
		}
	}
}

func TestTooFewPlayersAtRoundStartFinishesTheGame(t *testing.T) {
	saving, release := make(chan struct{}), make(chan struct{})
	lifecycle := &fakeLifecycle{onEndRound: func(call int) error {
		if call == 1 {
			close(saving)
			<-release
		}
		return nil
	}}
	room := newRunningRoom(t, lifecycle, fastSettings())
	host, other := guest("Host"), guest("Other")
	join(t, room, host)
	otherPlayer := join(t, room, other)
	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	<-saving
	removeForGood(room, otherPlayer)
	room.broadcast <- "removal was processed"
	close(release)

	waitForState(t, room, GameStateCompleted)
	if len(lifecycle.startRounds) != 0 || len(lifecycle.endGames[0].Scores) != 2 {
		t.Fatalf("expected both scores and no second round, got %+v", lifecycle.endGames)
	}
}

func TestRoundStartContinuesWhenAPlayerReturns(t *testing.T) {
	saving, release := make(chan struct{}), make(chan struct{})
	lifecycle := &fakeLifecycle{onEndRound: func(call int) error {
		if call == 1 {
			close(saving)
			<-release
		}
		return nil
	}}
	settings := fastSettings()
	settings.ReconnectGrace = time.Minute
	room := newRunningRoom(t, lifecycle, settings)
	host, other := guest("Host"), guest("Other")
	join(t, room, host)
	otherPlayer := join(t, room, other)
	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	<-saving
	removeForGood(room, otherPlayer)
	room.broadcast <- "removal was processed"
	close(release)
	join(t, room, other)
	waitForRound(t, room, 2)
}

func TestDrawerIsNotPickedTwiceWhileOthersWait(t *testing.T) {
	room, err := NewRoomUnitTest("rotation")
	if err != nil {
		t.Fatal(err)
	}
	var drawn []uuid.UUID
	for range 3 {
		room.players[&Player{Principal: guest("Player")}] = true
	}
	for range 3 {
		drawer := room.chooseDrawerLocked()
		if slices.Contains(drawn, drawer.ID()) {
			t.Fatal("a player drew twice before everyone had drawn")
		}
		drawn = append(drawn, drawer.ID())
		room.trackDrawers[newPrincipalScoreKey(drawer)] = true
	}
}

func TestSnapshotUsesConfiguredRoundDuration(t *testing.T) {
	lifecycle := &fakeLifecycle{}
	settings := fastSettings()
	settings.RoundDuration = 42 * time.Second
	room := newRunningRoom(t, lifecycle, settings)
	host := guest("Host")
	player := join(t, room, host)
	join(t, room, guest("Other"))
	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	if got := lifecycle.startGames[0].DurationSeconds; got != 42 {
		t.Fatalf("saved duration = %d, want 42", got)
	}
	game := lastSnapshot(t, player).Game
	if got := game.RoundEndsAt.Sub(game.RoundStartedAt); got != 42*time.Second {
		t.Fatalf("snapshot duration = %s, want 42s", got)
	}
}

// removeForGood makes a player leave without a chance to reconnect.
func removeForGood(room *Room, player *Player) {
	player.quit.Store(true)
	room.leave <- player
}
