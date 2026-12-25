package main

import (
	"fmt"
	"log/slog"
	"strconv"
	"strings"

	"mithrilTiles.abdulmoiz.net/internal/realtime"
)

type botProviderConfig struct {
	geminiAPIKey       string
	grokAPIKey         string
	groqAPIKey         string
	groqModel          string
	maxConcurrentCalls int
	dailyCallLimit     int
}

func loadBotProviderConfig(getenv func(string) string) (cfg botProviderConfig, err error) {
	cfg = botProviderConfig{
		geminiAPIKey: providerKey(getenv, "GEMINI_API_KEY"),
		grokAPIKey:   providerKey(getenv, "GROK_API_KEY"),
		groqAPIKey:   providerKey(getenv, "GROQ_API_KEY"),
		groqModel:    strings.TrimSpace(getenv("GROQ_MODEL")),
	}
	cfg.maxConcurrentCalls, err = positiveSetting(getenv, "BOT_MAX_CONCURRENT_CALLS", realtime.DefaultMaxConcurrentProviderCalls)
	if err != nil {
		return cfg, err
	}
	cfg.dailyCallLimit, err = positiveSetting(getenv, "BOT_DAILY_CALL_LIMIT", realtime.DefaultDailyProviderCalls)
	return cfg, err
}

// providerKey ignores the example values of earlier .env.example files, which
// would otherwise hide a real key of another provider.
func providerKey(getenv func(string) string, name string) string {
	key := strings.TrimSpace(getenv(name))
	if strings.EqualFold(key, "YOUR_"+name) {
		slog.Warn("ignoring an example API key", "variable", name)
		return ""
	}
	return key
}

// positiveSetting uses the fallback for an unset or empty variable.
func positiveSetting(getenv func(string) string, name string, fallback int) (int, error) {
	text := strings.TrimSpace(getenv(name))
	if text == "" {
		return fallback, nil
	}
	value, err := strconv.Atoi(text)
	if err != nil || value < 1 {
		return 0, fmt.Errorf("%s must be a whole number of at least 1, got %q", name, text)
	}
	return value, nil
}

// choose returns the AI providers of the first configured key, both under the
// same limits, or nil if bots should play without AI.
func (cfg botProviderConfig) choose() (name string, guesses realtime.GuessProvider, drawings realtime.DrawingProvider, err error) {
	switch {
	case cfg.groqAPIKey != "":
		name = "Groq"
		guesses = realtime.GroqGuessProvider{APIKey: cfg.groqAPIKey, Model: cfg.groqModel}
		drawings = realtime.GroqDrawingProvider{APIKey: cfg.groqAPIKey, Model: cfg.groqModel}
	case cfg.grokAPIKey != "":
		name = "Grok"
		guesses = realtime.GrokGuessProvider{APIKey: cfg.grokAPIKey}
		drawings = realtime.GrokDrawingProvider{APIKey: cfg.grokAPIKey}
	case cfg.geminiAPIKey != "":
		name = "Gemini"
		guesses = realtime.GeminiGuessProvider{APIKey: cfg.geminiAPIKey}
		drawings = realtime.GeminiDrawingProvider{APIKey: cfg.geminiAPIKey}
	default:
		return "", nil, nil, nil
	}
	limiter, err := realtime.NewProviderLimiter(cfg.maxConcurrentCalls, cfg.dailyCallLimit)
	if err != nil {
		return "", nil, nil, err
	}
	return name, limiter.LimitGuesses(guesses), limiter.LimitDrawings(drawings), nil
}
