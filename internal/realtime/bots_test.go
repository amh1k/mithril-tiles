package realtime

import (
	"context"
	"errors"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"mithrilTiles.abdulmoiz.net/internal/data"
)

// startWithBot starts a long game of one person and one quick bot.
func startWithBot(t *testing.T, provider fakeProvider, botDraws bool) (room *Room, human *Player, botID uuid.UUID) {
	t.Helper()
	settings := fastSettings()
	settings.RoundDuration = time.Hour
	room = newRunningRoom(t, &fakeLifecycle{}, settings)
	room.guessProvider, room.drawingProvider = provider, provider
	host := guest("Host")
	human = join(t, room, host)
	profile := data.BotProfile{ID: uuid.New(), Name: "Bot", IsActive: true, Difficulty: "hard", BehaviorStyle: "fast"}
	if err := room.AddBot(t.Context(), host.ID(), profile); err != nil {
		t.Fatal(err)
	}
	room.inspect(func() bool {
		for player := range room.players { // leaves one candidate for the drawer
			room.trackDrawers[newPrincipalScoreKey(player.Principal)] = (player.Type == botPlayer) != botDraws
		}
		return true
	})
	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	return room, human, profile.ID
}

func TestBotStopsAskingTheProviderAfterItsCorrectGuess(t *testing.T) {
	var calls atomic.Int32
	room, _, botID := startWithBot(t, fakeProvider{guess: func(context.Context, GuessInput) (string, error) {
		calls.Add(1)
		return "Castle.", nil
	}}, false)
	var runtime *BotRuntime
	eventually(t, "the bot has guessed", func() bool {
		return room.inspect(func() bool { runtime = room.botRuntimes[botID]; return room.correctGuesses == 1 })
	})
	eventually(t, "the bot stops", func() bool {
		select {
		case <-runtime.done:
			return true
		default:
			return false
		}
	})
	if calls.Load() != 1 {
		t.Fatalf("the provider was called %d times", calls.Load())
	}
}

func TestProviderCallsAreCanceledWithTheRoundAndTheRoom(t *testing.T) {
	for name, stop := range map[string]func(*Room){
		"round ends":  func(room *Room) { room.closeRound(1); room.stopBotRuntimes() },
		"room closes": (*Room).close,
	} {
		for _, botDraws := range []bool{true, false} {
			started, canceled := make(chan bool, 1), make(chan bool, 1)
			wait := func(ctx context.Context) error {
				started <- true
				<-ctx.Done()
				canceled <- true
				return ctx.Err()
			}
			logs := captureLogs(t)
			room, _, _ := startWithBot(t, fakeProvider{
				guess: func(ctx context.Context, _ GuessInput) (string, error) { return "", wait(ctx) },
				plan:  func(ctx context.Context, _ DrawingInput) ([]DrawStroke, error) { return nil, wait(ctx) },
			}, botDraws)
			<-started
			stop(room)
			select {
			case <-canceled:
			case <-time.After(5 * time.Second):
				t.Fatalf("%s, bot draws %t: the call goes on", name, botDraws)
			}
			if strings.Contains(logs.String(), "AI provider failed") {
				t.Errorf("%s: a canceled call was reported as a failure", name)
			}
		}
	}
}

func TestBotsUseTheFallbackWhenAProviderIsNoHelp(t *testing.T) {
	logs := captureLogs(t)
	room, err := NewRoomUnitTest("fallback")
	if err != nil {
		t.Fatal(err)
	}
	var reply string
	var plan []DrawStroke
	var providerErr error
	provider := fakeProvider{
		guess: func(context.Context, GuessInput) (string, error) { return reply, providerErr },
		plan:  func(context.Context, DrawingInput) ([]DrawStroke, error) { return plan, providerErr },
	}
	room.guessProvider, room.drawingProvider = provider, provider
	for text, want := range map[string]string{
		"Tame":                                  "tame",
		" **Tame.**\n":                          "tame",
		"":                                      "tree",
		"ta me":                                 "tree",
		"t\u202eme":                             "tree",
		"The word is tame, because of the ears": "tree",
		"tried":                                 "tree",
		strings.Repeat("t", 9000):               "tree",
	} {
		reply = text
		got := room.chooseBotGuess(t.Context(), GuessInput{MaskedWord: "t__e"}, map[string]struct{}{"tide": {}})
		if got != want {
			t.Errorf("reply %.20q led to the guess %q, want %q", text, got, want)
		}
	}
	reply = "tide" // already tried
	if got := room.chooseBotGuess(t.Context(), GuessInput{MaskedWord: "t__e"}, map[string]struct{}{"tide": {}}); got != "tree" {
		t.Errorf("a repeated reply led to the guess %q", got)
	}

	template := drawingTemplates["tree"]
	bad := stroke(0, 0, 1, 1)
	bad.Color = "red"
	good := []DrawStroke{stroke(0, 0, 1, 1)}
	for name, test := range map[string]struct{ plan, want []DrawStroke }{
		"usable":   {good, good},
		"empty":    {nil, template},
		"too long": {slices.Repeat(good, maxBotStrokes+1), template},
		"outside":  {[]DrawStroke{good[0], stroke(0, 0, 1, 2)}, template},
		"color":    {[]DrawStroke{bad}, template},
	} {
		plan = test.plan
		if got := room.planBotDrawing(t.Context(), DrawingInput{Word: "tree"}); !slices.Equal(got, test.want) {
			t.Errorf("%s plan led to %v", name, got)
		}
	}

	if logs.String() != "" {
		t.Errorf("unusable replies were logged: %s", logs)
	}
	providerErr = errors.New("provider is down")
	if got := room.planBotDrawing(t.Context(), DrawingInput{Word: "tree"}); !slices.Equal(got, template) {
		t.Errorf("a failed plan led to %v", got)
	}
	if got := logs.String(); !strings.Contains(got, "provider is down") || strings.Contains(got, "tree") {
		t.Errorf("unexpected log: %s", got)
	}
}

func TestBotsPlayOnWhenTheAILimitIsReached(t *testing.T) {
	logs := captureLogs(t)
	limiter := newTestLimiter(t, 1, 1)
	if err := limiter.acquire(); err != nil {
		t.Fatal(err)
	}
	provider := fakeProvider{plan: func(context.Context, DrawingInput) ([]DrawStroke, error) {
		t.Error("the provider was called beyond the limit")
		return nil, nil
	}}
	_, human, _ := startWithBot(t, fakeProvider{plan: limiter.LimitDrawings(provider).Plan}, true)
	eventually(t, "the bot draws", func() bool { return strings.Contains(received(human), `"draw_stroke"`) })
	if strings.Contains(logs.String(), "AI provider failed") {
		t.Errorf("reaching the limit was logged as a failure: %s", logs)
	}
}

func TestBotsGuessFromTheWordPackWithoutAI(t *testing.T) {
	provider := DeterministicGuessProvider{}
	input := GuessInput{MaskedWord: "___ ___a_", Vocabulary: []string{"Castle", "Ice Cream", "ice crown", "tree"}}
	if guess, err := provider.Guess(t.Context(), input); err != nil || guess != "Ice Cream" {
		t.Errorf("guessed %q, %v", guess, err)
	}
	input.PreviousGuesses = []string{"ice cream"}
	if guess, _ := provider.Guess(t.Context(), input); guess != "" {
		t.Errorf("guessed %q again", guess)
	}

	// The word of the fake game is "castle", which is not a built-in one.
	settings := fastSettings()
	settings.RoundDuration = time.Hour
	lifecycle := vocabularyLifecycle{&fakeLifecycle{}, []string{"river", "castle"}}
	room := newRunningRoom(t, lifecycle, settings)
	host := guest("Host")
	join(t, room, host)
	botID := addBot(t, room, host, "Bot")
	room.inspect(func() bool { // the bot has drawn already
		room.trackDrawers[principalScoreKey{Type: data.PrincipalBot, ID: botID}] = true
		return true
	})
	if err := startGame(room, host); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the bot scores", func() bool { return room.inspect(func() bool { return room.correctGuesses == 1 }) })
}

type vocabularyLifecycle struct {
	*fakeLifecycle
	words []string
}

func (l vocabularyLifecycle) StartGame(ctx context.Context, request GamePersistenceRequest) (*GamePersistenceResult, error) {
	result, err := l.fakeLifecycle.StartGame(ctx, request)
	if err == nil {
		result.BotVocabulary = l.words
	}
	return result, err
}
