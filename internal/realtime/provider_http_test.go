package realtime

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const testAPIKey = "secret-test-key"

// allProviders returns a call to every AI provider, which reports its error.
func allProviders(url string, timeout time.Duration) map[string]func(context.Context) error {
	calls := map[string]func(context.Context) error{}
	for name, provider := range map[string]GuessProvider{
		"Gemini guess": GeminiGuessProvider{APIKey: testAPIKey, BaseURL: url, Timeout: timeout},
		"Grok guess":   GrokGuessProvider{APIKey: testAPIKey, BaseURL: url, Timeout: timeout},
		"Groq guess":   GroqGuessProvider{APIKey: testAPIKey, BaseURL: url, Timeout: timeout},
	} {
		calls[name] = func(ctx context.Context) error {
			_, err := provider.Guess(ctx, GuessInput{MaskedWord: "____"})
			return err
		}
	}
	for name, provider := range map[string]DrawingProvider{
		"Gemini drawing": GeminiDrawingProvider{APIKey: testAPIKey, BaseURL: url, Timeout: timeout},
		"Grok drawing":   GrokDrawingProvider{APIKey: testAPIKey, BaseURL: url, Timeout: timeout},
		"Groq drawing":   GroqDrawingProvider{APIKey: testAPIKey, BaseURL: url, Timeout: timeout},
	} {
		calls[name] = func(ctx context.Context) error {
			_, err := provider.Plan(ctx, DrawingInput{Word: "secret-word"})
			return err
		}
	}
	return calls
}

func TestProviderErrorsRevealNothing(t *testing.T) {
	var redirected bool
	elsewhere := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { redirected = true }))
	defer elsewhere.Close()
	for name, reply := range map[string]http.HandlerFunc{
		"status": func(w http.ResponseWriter, _ *http.Request) {
			http.Error(w, testAPIKey+" secret-word", http.StatusUnauthorized)
		},
		"not JSON": func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "secret-word") },
		"too long": func(w http.ResponseWriter, _ *http.Request) {
			_, _ = io.WriteString(w, `{"secret-word":"`+strings.Repeat("x", 2*maxProviderResponseBytes)+`"}`)
		},
		"redirect": func(w http.ResponseWriter, r *http.Request) {
			http.Redirect(w, r, elsewhere.URL, http.StatusTemporaryRedirect)
		},
		"disconnect": func(http.ResponseWriter, *http.Request) { panic(http.ErrAbortHandler) },
		"cut off": func(w http.ResponseWriter, _ *http.Request) {
			_, _ = io.WriteString(w, `{"candidates":[{"content":{"parts":[{"text":"secret-word"}]},"finishReason":"MAX_TOKENS"}],
				"choices":[{"message":{"content":"secret-word"},"finish_reason":"length"}]}`)
		},
	} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if strings.Contains(r.URL.String(), testAPIKey) {
				t.Error("the API key is in the URL")
			}
			reply(w, r)
		}))
		for provider, call := range allProviders(server.URL, time.Second) {
			err := call(t.Context())
			if err == nil {
				t.Errorf("%s, %s: no error", name, provider)
				continue
			}
			if message := err.Error(); strings.Contains(message, "secret") || strings.Contains(message, server.URL) {
				t.Errorf("%s, %s: error reveals too much: %s", name, provider, message)
			}
			if name == "cut off" && !strings.Contains(err.Error(), "finish reason") {
				t.Errorf("%s: finish reason is missing: %v", provider, err)
			}
		}
		server.Close()
	}
	if redirected {
		t.Error("a provider followed a redirect")
	}
}

func TestProvidersStopWaiting(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		_, _ = io.WriteString(w, `{"candidates":`)
		_ = http.NewResponseController(w).Flush()
		<-r.Context().Done()
	}))
	defer server.Close()
	for provider, call := range allProviders(server.URL, 20*time.Millisecond) {
		if err := call(t.Context()); !errors.Is(err, context.DeadlineExceeded) {
			t.Errorf("%s ignored its timeout: %v", provider, err)
		}
	}
	for provider, call := range allProviders(server.URL, time.Hour) {
		ctx, cancel := context.WithCancel(t.Context())
		time.AfterFunc(20*time.Millisecond, cancel)
		if err := call(ctx); !errors.Is(err, context.Canceled) {
			t.Errorf("%s was not canceled: %v", provider, err)
		}
	}
}

func TestGeminiLeavesRoomForTheAnswer(t *testing.T) {
	var body string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sent, _ := io.ReadAll(r.Body)
		body = string(sent)
		_, _ = io.WriteString(w, `{"candidates":[{"content":{"parts":[{"text":"hmm","thought":true},{"text":"tree"}]},"finishReason":"STOP"}]}`)
	}))
	defer server.Close()
	guess, err := GeminiGuessProvider{APIKey: testAPIKey, BaseURL: server.URL}.Guess(t.Context(), GuessInput{MaskedWord: "____"})
	if err != nil || guess != "tree" {
		t.Fatalf("got %q, %v", guess, err)
	}
	for _, want := range []string{`"thinkingConfig":{"thinkingLevel":"minimal"}`, `"maxOutputTokens":1024`} {
		if !strings.Contains(body, want) {
			t.Errorf("request lacks %s: %s", want, body)
		}
	}
}

func TestGroqReasonsBrieflyWhereSupported(t *testing.T) {
	for model, want := range map[string]any{"": "low", "openai/gpt-oss-20b": "low", "another-model": nil} {
		var requests []map[string]any
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var request map[string]any
			if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
				t.Error(err)
			}
			requests = append(requests, request)
			w.WriteHeader(http.StatusTeapot)
		}))
		_, _ = GroqGuessProvider{APIKey: testAPIKey, BaseURL: server.URL, Model: model}.Guess(t.Context(), GuessInput{MaskedWord: "____"})
		_, _ = GroqDrawingProvider{APIKey: testAPIKey, BaseURL: server.URL, Model: model}.Plan(t.Context(), DrawingInput{})
		server.Close()

		if len(requests) != 2 {
			t.Fatalf("model %q: got %d requests, want 2", model, len(requests))
		}
		for _, request := range requests {
			if request["reasoning_effort"] != want {
				t.Errorf("model %q: got reasoning effort %v, want %v", model, request["reasoning_effort"], want)
			}
			if model == "" && request["model"] != defaultGroqModel {
				t.Errorf("got default model %v", request["model"])
			}
		}
	}
}
