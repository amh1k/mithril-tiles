package main

import (
	"context"
	"errors"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"mithrilTiles.abdulmoiz.net/internal/data"
	"mithrilTiles.abdulmoiz.net/internal/realtime"
)

type lifecycleFixture struct {
	app     *application
	service *gameLifecycleService
	host    data.Principal
	other   data.Principal
	late    data.Principal
	pack    *data.WordPack
}

func newLifecycleFixture(t *testing.T) *lifecycleFixture {
	t.Helper()
	app, server := NewTestApplicationE2E(t)
	fixture := &lifecycleFixture{app: app, service: newGameLifecycleService(app.models)}
	for i, principal := range []*data.Principal{&fixture.host, &fixture.other, &fixture.late} {
		token, err := GetAuthenticatedGuest(server, i+1)
		if err != nil {
			t.Fatal(err)
		}
		guest, err := app.models.GuestSessions.GetForToken(data.ScopeGuest, *token)
		if err != nil {
			t.Fatal(err)
		}
		*principal = *data.NewGuestPrincipal(guest)
	}
	fixture.pack = &data.WordPack{Name: "Lifecycle", Slug: "lifecycle", Description: "Lifecycle tests", IsActive: true}
	if err := app.models.WordPacks.Insert(fixture.pack); err != nil {
		t.Fatal(err)
	}
	for _, text := range []string{"castle", "river", "planet"} {
		word := &data.Word{WordPackID: fixture.pack.ID, Text: text, Difficulty: "easy"}
		if err := app.models.Words.Insert(word); err != nil {
			t.Fatal(err)
		}
	}
	return fixture
}

func (f *lifecycleFixture) startGame(t *testing.T, roomCode string) *data.Game {
	t.Helper()
	result, err := f.service.StartGame(context.Background(), realtime.GamePersistenceRequest{
		GameID:          uuid.New(),
		RoomCode:        roomCode,
		WordPackID:      f.pack.ID,
		Host:            f.host,
		Participants:    []data.Principal{f.host, f.other},
		Drawer:          f.host,
		DurationSeconds: 30,
	})
	if err != nil {
		t.Fatal(err)
	}
	return result.Game
}

func (f *lifecycleFixture) count(t *testing.T, query string, args ...any) int {
	t.Helper()
	var count int
	if err := f.app.models.Games.DB.QueryRow(context.Background(), query, args...).Scan(&count); err != nil {
		t.Fatal(err)
	}
	return count
}

func (f *lifecycleFixture) endRoundRequest(game *data.Game, round int) realtime.RoundEndRequest {
	return realtime.RoundEndRequest{
		GameID:      game.ID,
		RoomCode:    game.RoomCode,
		RoundNumber: round,
		EndedAt:     time.Now(),
		Scores: []realtime.PlayerRoundScore{
			{Principal: f.host, Points: 2},
			{Principal: f.other, Points: 5},
		},
	}
}

func TestGameLifecyclePersistence(t *testing.T) {
	fixture := newLifecycleFixture(t)
	ctx := context.Background()

	t.Run("round saves are idempotent, also when concurrent", func(t *testing.T) {
		game := fixture.startGame(t, "REPEAT01")
		endRound := fixture.endRoundRequest(game, 1)
		runTwice(t, func() error { return fixture.service.EndRound(ctx, endRound) })
		if got := fixture.count(t, `SELECT count(*) FROM round_scores WHERE game_id = $1`, game.ID); got != 2 {
			t.Fatalf("expected 2 round scores, got %d", got)
		}

		startRound := realtime.RoundStartRequest{
			GameID:          game.ID,
			RoomCode:        game.RoomCode,
			RoundNumber:     2,
			Drawer:          fixture.other,
			Participants:    []data.Principal{fixture.host, fixture.other, fixture.late},
			DurationSeconds: 30,
		}
		words := make(chan string, 2)
		runTwice(t, func() error {
			result, err := fixture.service.StartRound(ctx, startRound)
			if err == nil {
				words <- result.Word
			}
			return err
		})
		if first, second := <-words, <-words; first != second {
			t.Fatalf("repeated round start changed the word from %q to %q", first, second)
		}
		if got := fixture.count(t, `SELECT count(*) FROM game_rounds WHERE game_id = $1`, game.ID); got != 2 {
			t.Fatalf("expected 2 rounds, got %d", got)
		}
		if got := fixture.count(t, `SELECT count(*) FROM game_participants WHERE game_id = $1`, game.ID); got != 3 {
			t.Fatalf("expected 3 participants, got %d", got)
		}

		// Round 1 cannot be reopened, and ending it again leaves round 2 running.
		startRound.RoundNumber = 1
		if _, err := fixture.service.StartRound(ctx, startRound); !errors.Is(err, realtime.ErrSaveNotRetryable) {
			t.Fatalf("expected a completed round not to restart, got %v", err)
		}
		if err := fixture.service.EndRound(ctx, endRound); err != nil {
			t.Fatal(err)
		}
		if got := fixture.count(t, `SELECT count(*) FROM game_rounds WHERE game_id = $1 AND status = 'started'`, game.ID); got != 1 {
			t.Fatalf("expected round 2 to stay active, got %d active rounds", got)
		}
	})

	t.Run("only points are saved for a round", func(t *testing.T) {
		game := fixture.startGame(t, "NOPOINTS")
		endRound := fixture.endRoundRequest(game, 1)
		endRound.Scores[0].Points = 0
		if err := fixture.service.EndRound(ctx, endRound); err != nil {
			t.Fatal(err)
		}
		const query = `SELECT count(*) FROM round_scores WHERE game_id = $1 AND (points_earned <> 0) = $2`
		if with, without := fixture.count(t, query, game.ID, true), fixture.count(t, query, game.ID, false); with != 1 || without != 0 {
			t.Fatalf("saved %d scores with and %d without points", with, without)
		}
	})

	t.Run("a non-participant does not block the final scores", func(t *testing.T) {
		game := fixture.startGame(t, "STRAY001")
		result, err := fixture.service.EndGame(ctx, realtime.GameEndRequest{
			GameID:   game.ID,
			RoomCode: game.RoomCode,
			Scores: []realtime.PlayerFinalScore{
				{Principal: fixture.late, Points: 50},
				{Principal: fixture.host, Points: 3},
				{Principal: fixture.other, Points: 7},
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		if len(result.FinalScores) != 2 {
			t.Fatalf("expected 2 final scores, got %d", len(result.FinalScores))
		}
		winner := result.FinalScores[0]
		if winner.FinalScore != 7 || winner.FinalRank != 1 || !winner.IsWinner || result.FinalScores[1].FinalRank != 2 {
			t.Fatalf("unexpected ranking: %+v %+v", winner, result.FinalScores[1])
		}
	})

	t.Run("equal points share a rank", func(t *testing.T) {
		guest, err := fixture.app.models.GuestSessions.Insert(&data.GuestSession{DisplayName: "Fourth"})
		if err != nil {
			t.Fatal(err)
		}
		players := []data.Principal{fixture.host, fixture.other, fixture.late, *data.NewGuestPrincipal(guest)}
		stranger, err := fixture.app.models.GuestSessions.Insert(&data.GuestSession{DisplayName: "Stranger"})
		if err != nil {
			t.Fatal(err)
		}
		for roomCode, test := range map[string]struct{ points, ranks, winners []int }{
			"TIETOP01": {[]int{7, 3, 7, 1}, []int{1, 1, 3, 4}, []int{1, 1, 0, 0}},
			"TIELOW01": {[]int{4, 9, 4, 1}, []int{1, 2, 2, 4}, []int{1, 0, 0, 0}},
			"TIEZERO1": {[]int{0, 0, 0, 0}, []int{1, 1, 1, 1}, []int{0, 0, 0, 0}},
		} {
			game, err := fixture.service.StartGame(ctx, realtime.GamePersistenceRequest{
				GameID: uuid.New(), RoomCode: roomCode, WordPackID: fixture.pack.ID, Host: players[0],
				Participants: players, Drawer: players[0], DurationSeconds: 30,
			})
			if err != nil {
				t.Fatal(err)
			}
			// The skipped score of a stranger must not take a rank.
			request := realtime.GameEndRequest{GameID: game.Game.ID, RoomCode: roomCode, Scores: []realtime.PlayerFinalScore{
				{Principal: *data.NewGuestPrincipal(stranger), Points: 50},
			}}
			for i, player := range players {
				request.Scores = append(request.Scores, realtime.PlayerFinalScore{Principal: player, Points: test.points[i]})
			}
			result, err := fixture.service.EndGame(ctx, request)
			if err != nil {
				t.Fatal(err)
			}
			var ranks, winners []int
			for _, score := range result.FinalScores {
				ranks = append(ranks, score.FinalRank)
				if score.IsWinner {
					winners = append(winners, 1)
				} else {
					winners = append(winners, 0)
				}
			}
			if !slices.Equal(ranks, test.ranks) || !slices.Equal(winners, test.winners) {
				t.Errorf("%s: got ranks %v and winners %v", roomCode, ranks, winners)
			}

			repeated, err := fixture.service.EndGame(ctx, request)
			if err != nil {
				t.Fatal(err)
			}
			if !slices.EqualFunc(result.FinalScores, repeated.FinalScores, func(a, b *data.GameFinalScore) bool { return *a == *b }) {
				t.Errorf("%s: a repeated save returned another result", roomCode)
			}
		}
	})

	t.Run("only strangers' scores are refused for good", func(t *testing.T) {
		game := fixture.startGame(t, "STRAY002")
		_, err := fixture.service.EndGame(ctx, realtime.GameEndRequest{
			GameID:   game.ID,
			RoomCode: game.RoomCode,
			Scores:   []realtime.PlayerFinalScore{{Principal: fixture.late, Points: 1}},
		})
		if !errors.Is(err, realtime.ErrSaveNotRetryable) {
			t.Fatalf("expected non-retryable error, got %v", err)
		}
	})

	t.Run("repeating a start replaces the game that nobody has seen", func(t *testing.T) {
		request := realtime.GamePersistenceRequest{
			GameID: uuid.New(), RoomCode: "AGAIN001", WordPackID: fixture.pack.ID, Host: fixture.host,
			Participants: []data.Principal{fixture.host, fixture.other}, Drawer: fixture.other, DurationSeconds: 30,
		}
		if _, err := fixture.service.StartGame(ctx, request); err != nil {
			t.Fatal(err)
		}
		// Meanwhile, somebody else took the seat of the drawer.
		request.Participants, request.Drawer = []data.Principal{fixture.host, fixture.late}, fixture.late
		// Two attempts at once may refuse each other, as if the first one was slow.
		var saved atomic.Int32
		var attempts sync.WaitGroup
		for range 2 {
			attempts.Go(func() {
				result, err := fixture.service.StartGame(ctx, request)
				if err == nil && result.Game.ID == request.GameID {
					saved.Add(1)
				} else if errors.Is(err, realtime.ErrSaveNotRetryable) || errors.Is(err, realtime.ErrRoomCodeUsed) {
					t.Errorf("an attempt was refused for good: %v", err)
				}
			})
		}
		attempts.Wait()
		if saved.Load() == 0 {
			t.Fatal("no attempt saved the game under the requested ID")
		}
		for query, want := range map[string]int{
			`SELECT count(*) FROM games WHERE room_code = $1`:                                                                                                                1,
			`SELECT count(*) FROM game_rounds r JOIN games g ON g.id = r.game_id WHERE g.room_code = $1`:                                                                     1,
			`SELECT count(*) FROM game_participants p JOIN games g ON g.id = p.game_id WHERE g.room_code = $1`:                                                               2,
			`SELECT count(*) FROM game_participants WHERE guest_session_id = '` + fixture.late.ID().String() + `' AND game_id = (SELECT id FROM games WHERE room_code = $1)`: 1,
		} {
			if got := fixture.count(t, query, request.RoomCode); got != want {
				t.Errorf("%s: got %d, want %d", query, got, want)
			}
		}
	})

	t.Run("a start does not replace a finished game or one of another room", func(t *testing.T) {
		abandoned, running := fixture.startGame(t, "KEEP0001"), fixture.startGame(t, "KEEP0002")
		if err := fixture.service.AbandonGame(ctx, realtime.GameAbandonRequest{GameID: abandoned.ID, RoomCode: abandoned.RoomCode}); err != nil {
			t.Fatal(err)
		}
		for name, request := range map[string]realtime.GamePersistenceRequest{
			"finished":     {GameID: abandoned.ID, RoomCode: "KEEP0001"},
			"another room": {GameID: running.ID, RoomCode: "KEEP0003"},
		} {
			request.WordPackID, request.Host, request.Drawer, request.DurationSeconds = fixture.pack.ID, fixture.host, fixture.host, 30
			request.Participants = []data.Principal{fixture.host, fixture.other}
			if _, err := fixture.service.StartGame(ctx, request); err == nil {
				t.Errorf("%s: the game was replaced", name)
			}
		}
		_, err := fixture.service.StartGame(ctx, realtime.GamePersistenceRequest{
			GameID: uuid.New(), RoomCode: "KEEP0002", WordPackID: fixture.pack.ID, Host: fixture.host,
			Participants: []data.Principal{fixture.host, fixture.other}, Drawer: fixture.host, DurationSeconds: 30,
		})
		if !errors.Is(err, realtime.ErrRoomCodeUsed) {
			t.Errorf("expected ErrRoomCodeUsed while another game runs under the code, got %v", err)
		}
	})

	t.Run("abandoning a game that was never saved does nothing", func(t *testing.T) {
		if err := fixture.service.AbandonGame(ctx, realtime.GameAbandonRequest{GameID: uuid.New(), RoomCode: "NEVER001"}); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("abandoning closes the game and its active round", func(t *testing.T) {
		game := fixture.startGame(t, "ABANDON1")
		request := realtime.GameAbandonRequest{GameID: game.ID, RoomCode: game.RoomCode}
		runTwice(t, func() error { return fixture.service.AbandonGame(ctx, request) })

		if got := fixture.count(t, `SELECT count(*) FROM games WHERE id = $1 AND status = 'abandoned' AND ended_at IS NOT NULL`, game.ID); got != 1 {
			t.Fatal("game was not marked abandoned with an end time")
		}
		if got := fixture.count(t, `SELECT count(*) FROM game_rounds WHERE game_id = $1 AND status = 'abandoned' AND ended_at IS NOT NULL`, game.ID); got != 1 {
			t.Fatal("active round was not marked abandoned with an end time")
		}
		if err := fixture.service.EndRound(ctx, fixture.endRoundRequest(game, 1)); !errors.Is(err, realtime.ErrSaveNotRetryable) {
			t.Fatalf("expected ending an abandoned round to be refused, got %v", err)
		}
		_, err := fixture.service.StartRound(ctx, realtime.RoundStartRequest{
			GameID: game.ID, RoomCode: game.RoomCode, RoundNumber: 2,
			Drawer: fixture.host, Participants: []data.Principal{fixture.host, fixture.other}, DurationSeconds: 30,
		})
		if !errors.Is(err, realtime.ErrSaveNotRetryable) {
			t.Fatalf("expected an abandoned game not to start a round, got %v", err)
		}
	})

	t.Run("abandoning leaves a completed game alone", func(t *testing.T) {
		game := fixture.startGame(t, "ABANDON2")
		if _, err := fixture.service.EndGame(ctx, realtime.GameEndRequest{
			GameID: game.ID, RoomCode: game.RoomCode,
			Scores: []realtime.PlayerFinalScore{{Principal: fixture.host, Points: 1}},
		}); err != nil {
			t.Fatal(err)
		}
		if err := fixture.service.AbandonGame(ctx, realtime.GameAbandonRequest{GameID: game.ID, RoomCode: game.RoomCode}); err != nil {
			t.Fatal(err)
		}
		if got := fixture.count(t, `SELECT count(*) FROM games WHERE id = $1 AND status = 'completed'`, game.ID); got != 1 {
			t.Fatal("completed game was changed")
		}
	})

	t.Run("unusable word packs are reported as such", func(t *testing.T) {
		empty := &data.WordPack{Name: "Empty", Slug: "empty", IsActive: true}
		inactive := &data.WordPack{Name: "Inactive", Slug: "inactive", IsActive: false}
		for _, pack := range []*data.WordPack{empty, inactive} {
			if err := fixture.app.models.WordPacks.Insert(pack); err != nil {
				t.Fatal(err)
			}
		}
		if err := fixture.app.models.Words.Insert(&data.Word{WordPackID: inactive.ID, Text: "hidden", Difficulty: "easy"}); err != nil {
			t.Fatal(err)
		}
		for name, packID := range map[string]uuid.UUID{"empty": empty.ID, "inactive": inactive.ID, "unknown": uuid.New()} {
			_, err := fixture.service.StartGame(ctx, realtime.GamePersistenceRequest{
				GameID: uuid.New(), RoomCode: "NOPACK01", WordPackID: packID, Host: fixture.host,
				Participants: []data.Principal{fixture.host, fixture.other}, Drawer: fixture.host, DurationSeconds: 30,
			})
			if !errors.Is(err, realtime.ErrWordPackUnavailable) {
				t.Fatalf("%s pack: expected ErrWordPackUnavailable, got %v", name, err)
			}
		}
	})

	t.Run("words are not repeated while the pack has others", func(t *testing.T) {
		game := fixture.startGame(t, "WORDS001")
		words := map[uuid.UUID]int{}
		for round := 2; round <= 4; round++ {
			if err := fixture.service.EndRound(ctx, fixture.endRoundRequest(game, round-1)); err != nil {
				t.Fatal(err)
			}
			if _, err := fixture.service.StartRound(ctx, realtime.RoundStartRequest{
				GameID: game.ID, RoomCode: game.RoomCode, RoundNumber: round,
				Drawer: fixture.host, Participants: []data.Principal{fixture.host, fixture.other}, DurationSeconds: 30,
			}); err != nil {
				t.Fatal(err) // round 4 has to repeat a word
			}
		}
		for round := 1; round <= 3; round++ {
			saved, err := fixture.app.models.GameRounds.GetByGameAndRoundNumber(game.ID, round)
			if err != nil {
				t.Fatal(err)
			}
			words[saved.WordID]++
		}
		if len(words) != 3 {
			t.Fatalf("expected 3 different words in 3 rounds, got %d", len(words))
		}
	})

	t.Run("bots learn the words of the pack, and only if they play", func(t *testing.T) {
		profile := &data.BotProfile{Name: "Reader", BehaviorStyle: "fast", Difficulty: "easy", IsActive: true}
		if err := fixture.app.models.BotProfile.Insert(profile); err != nil {
			t.Fatal(err)
		}
		for roomCode, test := range map[string]struct {
			other data.Principal
			words []string
		}{
			"BOTWORD1": {*data.NewBotPrincipal(profile), []string{"castle", "planet", "river"}},
			"BOTWORD2": {fixture.other, nil},
		} {
			result, err := fixture.service.StartGame(ctx, realtime.GamePersistenceRequest{
				GameID:          uuid.New(),
				RoomCode:        roomCode,
				WordPackID:      fixture.pack.ID,
				Host:            fixture.host,
				Participants:    []data.Principal{fixture.host, test.other},
				Drawer:          fixture.host,
				DurationSeconds: 30,
			})
			if err != nil {
				t.Fatal(err)
			}
			slices.Sort(result.BotVocabulary)
			if !slices.Equal(result.BotVocabulary, test.words) {
				t.Errorf("%s: bots know %v, want %v", roomCode, result.BotVocabulary, test.words)
			}
		}
	})

	t.Run("only stale games are abandoned", func(t *testing.T) {
		stale, recent := fixture.startGame(t, "STALE001"), fixture.startGame(t, "RECENT01")
		for _, query := range []string{
			`UPDATE games SET started_at = now() - interval '16 minutes' WHERE id = $1`,
			`UPDATE game_rounds SET started_at = now() - interval '16 minutes' WHERE game_id = $1`,
		} {
			if _, err := fixture.app.models.Games.DB.Exec(ctx, query, stale.ID); err != nil {
				t.Fatal(err)
			}
		}
		if abandoned, err := fixture.app.models.Games.AbandonStaleGames(ctx, 15*time.Minute); err != nil || abandoned != 1 {
			t.Fatalf("abandoned %d games (%v), want 1", abandoned, err)
		}
		for status, game := range map[string]*data.Game{"abandoned": stale, "started": recent} {
			for _, query := range []string{
				`SELECT count(*) FROM games WHERE id = $1 AND status = $2 AND (ended_at IS NULL) = ($2 = 'started')`,
				`SELECT count(*) FROM game_rounds WHERE game_id = $1 AND status = $2 AND (ended_at IS NULL) = ($2 = 'started')`,
			} {
				if got := fixture.count(t, query, game.ID, status); got != 1 {
					t.Fatalf("game %s and its round should be %s", game.RoomCode, status)
				}
			}
		}
	})

	t.Run("saves for an unknown game are refused for good", func(t *testing.T) {
		request := fixture.endRoundRequest(&data.Game{ID: uuid.New(), RoomCode: "MISSING1"}, 1)
		if err := fixture.service.EndRound(ctx, request); !errors.Is(err, realtime.ErrSaveNotRetryable) {
			t.Fatalf("expected non-retryable error, got %v", err)
		}
	})
}

// runTwice calls save twice at the same time and expects both calls to succeed.
func runTwice(t *testing.T, save func() error) {
	t.Helper()
	results := make(chan error, 2)
	for range 2 {
		go func() { results <- save() }()
	}
	for range 2 {
		if err := <-results; err != nil {
			t.Fatal(err)
		}
	}
}
