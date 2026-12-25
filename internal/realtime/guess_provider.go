package realtime

import (
	"context"
	"fmt"
	"math/rand"
	"net/http"
	"slices"
	"sort"
	"strings"
	"time"
	"unicode"
)

type GuessInput struct {
	RoundNo         int
	MaskedWord      string
	Strokes         []DrawStroke
	PreviousGuesses []string
	Vocabulary      []string // for guesses without AI; not sent to providers
}

type GuessProvider interface {
	Guess(ctx context.Context, input GuessInput) (string, error)
}

// DeterministicGuessProvider guesses words of the pack that fit the mask. It
// does not look at the drawing.
type DeterministicGuessProvider struct{}

func (DeterministicGuessProvider) Guess(ctx context.Context, input GuessInput) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}

	attempted := make(map[string]struct{}, len(input.PreviousGuesses))
	for _, guess := range input.PreviousGuesses {
		attempted[strings.ToLower(strings.TrimSpace(guess))] = struct{}{}
	}
	fitting := slices.DeleteFunc(slices.Clone(input.Vocabulary), func(word string) bool {
		return validProviderGuess(input.MaskedWord, word, attempted) == ""
	})
	if len(fitting) > 0 {
		return fitting[rand.Intn(len(fitting))], nil
	}
	for _, candidate := range templateCandidates() {
		if validProviderGuess(input.MaskedWord, candidate, attempted) != "" {
			return candidate, nil
		}
	}
	return "", nil
}

// Google answers requests for the retired gemini-2.5-flash with this model.
const defaultGeminiGuessModel = "gemini-3.5-flash-lite"
const defaultGrokGuessModel = "grok-4.3"

// defaultGroqModel is Groq's replacement for llama-3.3-70b-versatile, which it
// shut down in August 2026.
const defaultGroqModel = "openai/gpt-oss-120b"

const defaultGroqGuessTimeout = 10 * time.Second

type GeminiGuessProvider struct {
	APIKey  string
	BaseURL string
	Client  *http.Client
	Model   string
	Timeout time.Duration
}

func (p GeminiGuessProvider) Guess(ctx context.Context, input GuessInput) (string, error) {
	if strings.TrimSpace(p.APIKey) == "" {
		return "", fmt.Errorf("gemini API key is not configured")
	}
	ctx, cancel := context.WithTimeout(ctx, p.timeout())
	defer cancel()

	payload := geminiGenerateContentRequest{
		Contents: []geminiContent{{
			Parts: []geminiPart{{Text: geminiGuessPrompt(input)}},
		}},
		GenerationConfig: geminiGenerationConfig{
			Temperature:      0.2,
			MaxOutputTokens:  maxGuessOutputTokens,
			ResponseMIMEType: "text/plain",
			ThinkingConfig:   leastGeminiThinking,
		},
	}
	endpoint := fmt.Sprintf("%s/v1beta/models/%s:generateContent", p.baseURL(), p.model())
	var result geminiGenerateContentResponse
	if err := postToProvider(ctx, p.client(), "Gemini guess", endpoint, geminiHeader(p.APIKey), payload, &result); err != nil {
		return "", err
	}
	return result.text("Gemini guess")
}

type geminiGenerateContentRequest struct {
	Contents         []geminiContent        `json:"contents"`
	GenerationConfig geminiGenerationConfig `json:"generationConfig"`
}

type geminiContent struct {
	Parts []geminiPart `json:"parts"`
}

type geminiPart struct {
	Text    string `json:"text"`
	Thought bool   `json:"thought,omitempty"`
}

type geminiGenerationConfig struct {
	Temperature      float64              `json:"temperature"`
	MaxOutputTokens  int                  `json:"maxOutputTokens"`
	ResponseMIMEType string               `json:"responseMimeType"`
	ThinkingConfig   geminiThinkingConfig `json:"thinkingConfig"`
}

type geminiThinkingConfig struct {
	ThinkingLevel string `json:"thinkingLevel"`
}

// leastGeminiThinking leaves the time and the output limit to the answer.
var leastGeminiThinking = geminiThinkingConfig{ThinkingLevel: "minimal"}

type geminiGenerateContentResponse struct {
	Candidates []struct {
		Content      geminiContent `json:"content"`
		FinishReason string        `json:"finishReason"`
	} `json:"candidates"`
}

func (p GeminiGuessProvider) baseURL() string {
	if p.BaseURL != "" {
		return strings.TrimRight(p.BaseURL, "/")
	}
	return "https://generativelanguage.googleapis.com"
}

func (p GeminiGuessProvider) client() *http.Client {
	if p.Client != nil {
		return p.Client
	}
	return providerHTTPClient
}

func (p GeminiGuessProvider) model() string {
	if p.Model != "" {
		return p.Model
	}
	return defaultGeminiGuessModel
}

func (p GeminiGuessProvider) timeout() time.Duration {
	if p.Timeout > 0 {
		return p.Timeout
	}
	return 2 * time.Second
}

// GrokGuessProvider implements GuessProvider using xAI's OpenAI-compatible API.
type GrokGuessProvider struct {
	APIKey  string
	BaseURL string
	Client  *http.Client
	Model   string
	Timeout time.Duration
}

func (p GrokGuessProvider) Guess(ctx context.Context, input GuessInput) (string, error) {
	if strings.TrimSpace(p.APIKey) == "" {
		return "", fmt.Errorf("Grok API key is not configured")
	}
	ctx, cancel := context.WithTimeout(ctx, p.timeout())
	defer cancel()

	payload := grokChatCompletionRequest{
		Model:       p.model(),
		Messages:    []grokChatMessage{{Role: "user", Content: geminiGuessPrompt(input)}},
		Temperature: 0.2,
		MaxTokens:   maxGuessOutputTokens,
	}
	var result grokChatCompletionResponse
	if err := postToProvider(ctx, p.client(), "Grok guess", p.baseURL()+"/chat/completions", bearerHeader(p.APIKey), payload, &result); err != nil {
		return "", err
	}
	return result.text("Grok guess")
}

type grokChatCompletionRequest struct {
	Model          string              `json:"model"`
	Messages       []grokChatMessage   `json:"messages"`
	Temperature    float64             `json:"temperature"`
	MaxTokens      int                 `json:"max_tokens"`
	ResponseFormat *grokResponseFormat `json:"response_format,omitempty"`
	// ReasoningEffort is refused by models that do not support it.
	ReasoningEffort string `json:"reasoning_effort,omitempty"`
}

type grokChatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type grokResponseFormat struct {
	Type       string             `json:"type"`
	JSONSchema grokJSONSchemaSpec `json:"json_schema"`
}

type grokJSONSchemaSpec struct {
	Name   string         `json:"name"`
	Strict bool           `json:"strict"`
	Schema map[string]any `json:"schema"`
}

type grokChatCompletionResponse struct {
	Choices []struct {
		Message struct {
			Content string `json:"content"`
		} `json:"message"`
		FinishReason string `json:"finish_reason"`
	} `json:"choices"`
}

func (p GrokGuessProvider) baseURL() string {
	if p.BaseURL != "" {
		return strings.TrimRight(p.BaseURL, "/")
	}
	return "https://api.x.ai/v1"
}

func (p GrokGuessProvider) client() *http.Client {
	if p.Client != nil {
		return p.Client
	}
	return providerHTTPClient
}

func (p GrokGuessProvider) model() string {
	if p.Model != "" {
		return p.Model
	}
	return defaultGrokGuessModel
}

func (p GrokGuessProvider) timeout() time.Duration {
	if p.Timeout > 0 {
		return p.Timeout
	}
	return 2 * time.Second
}

// GroqGuessProvider implements GuessProvider using Groq's OpenAI-compatible API.
type GroqGuessProvider struct {
	APIKey  string
	BaseURL string
	Client  *http.Client
	Model   string
	Timeout time.Duration
}

func (p GroqGuessProvider) Guess(ctx context.Context, input GuessInput) (string, error) {
	if strings.TrimSpace(p.APIKey) == "" {
		return "", fmt.Errorf("Groq API key is not configured")
	}
	ctx, cancel := context.WithTimeout(ctx, p.timeout())
	defer cancel()

	payload := grokChatCompletionRequest{
		Model:       p.model(),
		Messages:    []grokChatMessage{{Role: "user", Content: geminiGuessPrompt(input)}},
		Temperature: 0.2,
		MaxTokens:   maxGuessOutputTokens,

		ReasoningEffort: groqReasoningEffort(p.model()),
	}
	var result grokChatCompletionResponse
	if err := postToProvider(ctx, p.client(), "Groq guess", p.baseURL()+"/chat/completions", bearerHeader(p.APIKey), payload, &result); err != nil {
		return "", err
	}
	return result.text("Groq guess")
}

// groqReasoningEffort leaves the time and the output limit to the answer. Groq
// supports the setting for the GPT-OSS models only.
func groqReasoningEffort(model string) string {
	if strings.HasPrefix(model, "openai/gpt-oss-") {
		return "low"
	}
	return ""
}

func (p GroqGuessProvider) baseURL() string {
	if p.BaseURL != "" {
		return strings.TrimRight(p.BaseURL, "/")
	}
	return "https://api.groq.com/openai/v1"
}

func (p GroqGuessProvider) client() *http.Client {
	if p.Client != nil {
		return p.Client
	}
	return providerHTTPClient
}

func (p GroqGuessProvider) model() string {
	if p.Model != "" {
		return p.Model
	}
	return defaultGroqModel
}

func (p GroqGuessProvider) timeout() time.Duration {
	if p.Timeout > 0 {
		return p.Timeout
	}
	return defaultGroqGuessTimeout
}

func geminiGuessPrompt(input GuessInput) string {
	strokes := input.Strokes
	if len(strokes) > 64 {
		strokes = strokes[len(strokes)-64:]
	}

	var prompt strings.Builder
	prompt.WriteString("You are guessing a drawing-game word. Return only one candidate word or phrase that matches the masked word. Do not explain.\n")
	fmt.Fprintf(&prompt, "Masked word: %s\n", input.MaskedWord)
	if len(input.PreviousGuesses) > 0 {
		fmt.Fprintf(&prompt, "Already guessed: %s\n", strings.Join(input.PreviousGuesses, ", "))
	}
	prompt.WriteString("Recent public drawing strokes:\n")
	for _, stroke := range strokes {
		fmt.Fprintf(&prompt, "%.2f,%.2f -> %.2f,%.2f\n", stroke.FromX, stroke.FromY, stroke.ToX, stroke.ToY)
	}
	return prompt.String()
}

func attemptedGuesses(attempted map[string]struct{}) []string {
	guesses := make([]string, 0, len(attempted))
	for guess := range attempted {
		guesses = append(guesses, guess)
	}
	sort.Strings(guesses)
	return guesses
}

// validProviderGuess returns the reply as a guess if it fits the masked word and
// is new. The reply may come from an AI model: "Tree." counts as "tree", while
// anything that is not just a word of the right length is refused.
func validProviderGuess(maskedWord, reply string, attempted map[string]struct{}) string {
	maskedWord = strings.TrimSpace(maskedWord)
	if len(reply) > 8*len(maskedWord)+64 {
		return ""
	}
	guess := strings.ToLower(cleanText(reply))
	bare := strings.TrimFunc(guess, func(character rune) bool {
		return !unicode.IsLetter(character) && !unicode.IsNumber(character) && !unicode.IsMark(character)
	})
	for _, candidate := range []string{guess, bare} {
		if candidate == "" || !matchesMask(maskedWord, candidate) {
			continue
		}
		if _, alreadyTried := attempted[candidate]; !alreadyTried {
			return candidate
		}
	}
	return ""
}

func templateCandidates() []string {
	candidates := make([]string, 0, len(drawingTemplates))
	for candidate := range drawingTemplates {
		candidates = append(candidates, candidate)
	}
	sort.Strings(candidates)
	return candidates
}
