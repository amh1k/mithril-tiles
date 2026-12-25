package realtime

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeProvider answers both kinds of calls with the given functions.
type fakeProvider struct {
	guess func(context.Context, GuessInput) (string, error)
	plan  func(context.Context, DrawingInput) ([]DrawStroke, error)
}

func (p fakeProvider) Guess(ctx context.Context, input GuessInput) (string, error) {
	return p.guess(ctx, input)
}

func (p fakeProvider) Plan(ctx context.Context, input DrawingInput) ([]DrawStroke, error) {
	return p.plan(ctx, input)
}

// logBuffer collects what is logged while a test runs.
type logBuffer struct {
	mu   sync.Mutex
	text bytes.Buffer
}

func (b *logBuffer) Write(line []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.text.Write(line)
}

func (b *logBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.text.String()
}

func captureLogs(t *testing.T) *logBuffer {
	t.Helper()
	logs := &logBuffer{}
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(logs, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	return logs
}

func newTestLimiter(t *testing.T, maxConcurrent, daily int) *ProviderLimiter {
	t.Helper()
	limiter, err := NewProviderLimiter(maxConcurrent, daily)
	if err != nil {
		t.Fatal(err)
	}
	return limiter
}

func TestGuessesAndDrawingsShareTheConcurrencyLimit(t *testing.T) {
	started, finish := make(chan bool, 2), make(chan bool)
	provider := fakeProvider{
		guess: func(ctx context.Context, _ GuessInput) (string, error) {
			if _, bounded := ctx.Deadline(); !bounded {
				t.Error("a guess has no timeout")
			}
			started <- true
			<-finish
			return "tree", nil
		},
		plan: func(ctx context.Context, _ DrawingInput) ([]DrawStroke, error) {
			if _, bounded := ctx.Deadline(); !bounded {
				t.Error("a drawing has no timeout")
			}
			started <- true
			<-finish
			return nil, nil
		},
	}
	limiter := newTestLimiter(t, 2, 100)
	guesses, drawings := limiter.LimitGuesses(provider), limiter.LimitDrawings(provider)
	var calls sync.WaitGroup
	calls.Go(func() { _, _ = guesses.Guess(t.Context(), GuessInput{}) })
	calls.Go(func() { _, _ = drawings.Plan(t.Context(), DrawingInput{}) })
	<-started
	<-started

	refused := make(chan error, 2)
	go func() {
		_, err := guesses.Guess(t.Context(), GuessInput{})
		refused <- err
		_, err = drawings.Plan(t.Context(), DrawingInput{})
		refused <- err
	}()
	for range 2 {
		select {
		case err := <-refused:
			if !errors.Is(err, errProviderLimit) {
				t.Errorf("a third call returned %v", err)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("a third call was started or made to wait")
		}
	}
	close(finish)
	calls.Wait()
	if _, err := guesses.Guess(t.Context(), GuessInput{}); err != nil {
		t.Errorf("finished calls still count: %v", err)
	}
	if limiter.today != 3 {
		t.Errorf("%d calls were counted, want 3", limiter.today)
	}
}

func TestDailyLimitIsLoggedOnceAndEndsAtMidnight(t *testing.T) {
	logs := captureLogs(t)
	limiter := newTestLimiter(t, 1, 2)
	now := time.Date(2026, 1, 1, 23, 59, 0, 0, time.UTC)
	limiter.now = func() time.Time { return now }
	guesses := limiter.LimitGuesses(fakeProvider{guess: func(context.Context, GuessInput) (string, error) {
		return "", errors.New("failed calls cost money too")
	}})
	for day := 1; day <= 2; day++ {
		for call := range 10 {
			_, err := guesses.Guess(t.Context(), GuessInput{})
			if limited := errors.Is(err, errProviderLimit); limited != (call >= 2) {
				t.Fatalf("day %d, call %d: %v", day, call, err)
			}
		}
		if got := strings.Count(logs.String(), "daily limit"); got != day {
			t.Fatalf("day %d: the limit was logged %d times", day, got)
		}
		now = now.Add(time.Minute)
	}
}

func TestPanickingProviderDoesNotKeepItsSlot(t *testing.T) {
	limiter := newTestLimiter(t, 1, 10)
	func() {
		defer func() { _ = recover() }()
		_, _ = limiter.LimitGuesses(fakeProvider{}).Guess(t.Context(), GuessInput{})
	}()
	if err := limiter.acquire(); err != nil {
		t.Fatal(err)
	}
}
