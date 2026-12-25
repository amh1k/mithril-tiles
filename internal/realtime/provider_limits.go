package realtime

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"
)

const (
	DefaultMaxConcurrentProviderCalls = 8
	DefaultDailyProviderCalls         = 2000

	// maxProviderCallTime bounds every call, whatever the provider's own timeout.
	maxProviderCallTime = 20 * time.Second
)

// errProviderLimit is expected under load; bots then use the built-in fallback.
var errProviderLimit = errors.New("limit of AI calls reached")

// ProviderLimiter bounds the AI calls of the whole process. All providers must
// share one. Days are counted in UTC, and a restart begins a new count.
type ProviderLimiter struct {
	maxConcurrent int
	dailyLimit    int
	now           func() time.Time

	mu      sync.Mutex
	running int
	day     string
	today   int
	logged  bool // the daily limit was logged today
}

func NewProviderLimiter(maxConcurrent, dailyLimit int) (*ProviderLimiter, error) {
	if maxConcurrent < 1 || dailyLimit < 1 {
		return nil, fmt.Errorf("limits of AI calls must be at least 1, got %d at once and %d per day", maxConcurrent, dailyLimit)
	}
	return &ProviderLimiter{maxConcurrent: maxConcurrent, dailyLimit: dailyLimit, now: time.Now}, nil
}

// LimitGuesses returns the provider with the limits applied to its calls.
func (l *ProviderLimiter) LimitGuesses(provider GuessProvider) GuessProvider {
	return limitedGuessProvider{limiter: l, provider: provider}
}

// LimitDrawings returns the provider with the limits applied to its calls.
func (l *ProviderLimiter) LimitDrawings(provider DrawingProvider) DrawingProvider {
	return limitedDrawingProvider{limiter: l, provider: provider}
}

// acquire never waits: a late answer is worth less to a bot than a simple one.
func (l *ProviderLimiter) acquire() error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if day := l.now().UTC().Format(time.DateOnly); day != l.day {
		l.day, l.today, l.logged = day, 0, false
	}
	if l.today >= l.dailyLimit {
		if !l.logged {
			l.logged = true
			slog.Warn("daily limit of AI calls reached; bots use built-in drawings and guesses until midnight UTC", "limit", l.dailyLimit)
		}
		return errProviderLimit
	}
	if l.running >= l.maxConcurrent {
		return errProviderLimit
	}
	l.running++
	l.today++
	return nil
}

func (l *ProviderLimiter) release() {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.running--
}

type limitedGuessProvider struct {
	limiter  *ProviderLimiter
	provider GuessProvider
}

func (p limitedGuessProvider) Guess(ctx context.Context, input GuessInput) (string, error) {
	if err := p.limiter.acquire(); err != nil {
		return "", err
	}
	defer p.limiter.release()
	ctx, cancel := context.WithTimeout(ctx, maxProviderCallTime)
	defer cancel()
	return p.provider.Guess(ctx, input)
}

type limitedDrawingProvider struct {
	limiter  *ProviderLimiter
	provider DrawingProvider
}

func (p limitedDrawingProvider) Plan(ctx context.Context, input DrawingInput) ([]DrawStroke, error) {
	if err := p.limiter.acquire(); err != nil {
		return nil, err
	}
	defer p.limiter.release()
	ctx, cancel := context.WithTimeout(ctx, maxProviderCallTime)
	defer cancel()
	return p.provider.Plan(ctx, input)
}
