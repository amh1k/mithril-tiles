package main

import (
	"strings"
	"testing"
)

func TestBotProviderConfig(t *testing.T) {
	for name, test := range map[string]struct {
		env           map[string]string
		provider      string
		calls, perDay int
		invalid       string // variable named in the error
	}{
		"nothing set":        {nil, "", 8, 2000, ""},
		"example keys":       {map[string]string{"GROQ_API_KEY": "YOUR_GROQ_API_KEY", "GEMINI_API_KEY": "real"}, "Gemini", 8, 2000, ""},
		"first key wins":     {map[string]string{"GROQ_API_KEY": "a", "GROK_API_KEY": "b", "GEMINI_API_KEY": "c"}, "Groq", 8, 2000, ""},
		"Grok before Gemini": {map[string]string{"GROK_API_KEY": "b", "GEMINI_API_KEY": "c"}, "Grok", 8, 2000, ""},
		"limits":             {map[string]string{"BOT_MAX_CONCURRENT_CALLS": " 3 ", "BOT_DAILY_CALL_LIMIT": "50"}, "", 3, 50, ""},
		"empty limits":       {map[string]string{"BOT_MAX_CONCURRENT_CALLS": "", "BOT_DAILY_CALL_LIMIT": " "}, "", 8, 2000, ""},
		"not a number":       {map[string]string{"BOT_DAILY_CALL_LIMIT": "many"}, "", 0, 0, "BOT_DAILY_CALL_LIMIT"},
		"zero":               {map[string]string{"BOT_MAX_CONCURRENT_CALLS": "0"}, "", 0, 0, "BOT_MAX_CONCURRENT_CALLS"},
		"negative":           {map[string]string{"BOT_DAILY_CALL_LIMIT": "-1"}, "", 0, 0, "BOT_DAILY_CALL_LIMIT"},
	} {
		t.Run(name, func(t *testing.T) {
			cfg, err := loadBotProviderConfig(func(key string) string { return test.env[key] })
			if test.invalid != "" {
				if err == nil || !strings.Contains(err.Error(), test.invalid) {
					t.Fatalf("got error %v", err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			provider, guesses, drawings, err := cfg.choose()
			if err != nil {
				t.Fatal(err)
			}
			if provider != test.provider || (guesses == nil) != (provider == "") || (drawings == nil) != (provider == "") {
				t.Errorf("chose %q, want %q", provider, test.provider)
			}
			if cfg.maxConcurrentCalls != test.calls || cfg.dailyCallLimit != test.perDay {
				t.Errorf("got limits %d and %d", cfg.maxConcurrentCalls, cfg.dailyCallLimit)
			}
		})
	}
}
