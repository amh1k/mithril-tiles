package realtime

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"unicode"
)

const maxProviderResponseBytes = 64 << 10

// The output limits include the hidden reasoning of models that think before
// they answer. If it uses up the limit, there is no answer at all.
const (
	maxGuessOutputTokens   = 1024
	maxDrawingOutputTokens = 8192
)

// providerHTTPClient does not follow redirects, which could carry the API key
// or the prompt to another host.
var providerHTTPClient = &http.Client{
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// postToProvider sends a JSON request and decodes the JSON reply into result.
// Its errors are logged, so they contain nothing of the request or the reply.
func postToProvider(ctx context.Context, client *http.Client, name, endpoint string, header http.Header, payload, result any) error {
	body, err := json.Marshal(payload)
	if err != nil {
		return fmt.Errorf("%s: encode request", name)
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("%s: invalid endpoint", name)
	}
	for key, values := range header {
		request.Header[key] = values
	}
	request.Header.Set("Content-Type", "application/json")

	response, err := client.Do(request)
	if err != nil {
		var urlError *url.Error
		if errors.As(err, &urlError) {
			err = urlError.Err
		}
		return fmt.Errorf("%s: request failed: %w", name, err)
	}
	defer response.Body.Close()
	if response.StatusCode < http.StatusOK || response.StatusCode >= http.StatusMultipleChoices {
		return fmt.Errorf("%s: returned status %d", name, response.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, maxProviderResponseBytes)).Decode(result); err != nil {
		if ctx.Err() != nil {
			return fmt.Errorf("%s: read reply: %w", name, ctx.Err())
		}
		return fmt.Errorf("%s: reply is not valid JSON or too long", name)
	}
	return nil
}

func bearerHeader(apiKey string) http.Header {
	return http.Header{"Authorization": {"Bearer " + apiKey}}
}

func geminiHeader(apiKey string) http.Header {
	return http.Header{"X-Goog-Api-Key": {apiKey}}
}

// text returns the answer without the model's thoughts.
func (r geminiGenerateContentResponse) text(name string) (string, error) {
	if len(r.Candidates) == 0 {
		return "", fmt.Errorf("%s: no candidate", name)
	}
	var text strings.Builder
	for _, part := range r.Candidates[0].Content.Parts {
		if !part.Thought {
			text.WriteString(part.Text)
		}
	}
	return completeAnswer(name, text.String(), r.Candidates[0].FinishReason, "STOP")
}

func (r grokChatCompletionResponse) text(name string) (string, error) {
	if len(r.Choices) == 0 {
		return "", fmt.Errorf("%s: no candidate", name)
	}
	return completeAnswer(name, r.Choices[0].Message.Content, r.Choices[0].FinishReason, "stop")
}

// completeAnswer refuses an answer that is empty or was cut off, and reports
// the finish reason, which tells an output limit from a refusal.
func completeAnswer(name, text, finishReason, complete string) (string, error) {
	text = strings.TrimSpace(text)
	if text == "" || (finishReason != "" && finishReason != complete) {
		return "", fmt.Errorf("%s: no complete answer (finish reason %q)", name, loggableReason(finishReason))
	}
	return text, nil
}

// loggableReason keeps an unexpected value from filling the log.
func loggableReason(reason string) string {
	for _, character := range reason {
		if character != '_' && (character > unicode.MaxASCII || !unicode.IsLetter(character)) {
			return "unexpected"
		}
	}
	if len(reason) > 40 {
		return "unexpected"
	}
	return reason
}
