package realtime

import (
	"encoding/json"
	"math"
	"strings"
	"testing"
	"unicode"
)

// These run their examples as ordinary tests. To search for new ones, use for
// example: go test ./internal/realtime -run '^$' -fuzz FuzzAnswer -fuzztime 60s

// FuzzAnswer checks that no way of writing around the word gets it past the
// filter that keeps it out of the chat.
func FuzzAnswer(f *testing.F) {
	for _, example := range [][2]string{
		{"castle", "it is a"}, {"ice cream", "Ice-Cream!"}, {"C++", "c"}, {"été", "ÉTÉ"}, {"a", "a a a"}, {"it's", "its"}, {"🐉", "x"},
	} {
		f.Add(example[0], example[1])
	}
	f.Fuzz(func(t *testing.T, answer, text string) {
		answer = cleanText(answer) // words are stored and chat arrives cleaned
		text = cleanText(text)
		if answer == "" {
			return
		}
		if !isAnswer(answer, answer) || !isGuessLength(answer, answer) {
			t.Fatalf("the word %q is not accepted as its own guess", answer)
		}
		if isAnswer(text, answer) && !mentionsAnswer(text, answer) {
			t.Fatalf("%q answers %q without mentioning it", text, answer)
		}
		if message := text + " " + answer + " " + text; !mentionsAnswer(message, answer) {
			t.Fatalf("%q gets the word %q past the filter", message, answer)
		}
	})
}

// FuzzHints checks that hints stay hints, whatever the word is.
func FuzzHints(f *testing.F) {
	for _, word := range []string{"castle", "ice cream", "a", "ab", " été ", "🐉🐉🐉", "x-ray"} {
		f.Add(word)
	}
	f.Fuzz(func(t *testing.T, word string) {
		word = cleanText(word)
		if word == "" || strings.ContainsRune(word, '_') {
			return
		}
		hints := newWordHints(word)
		letters, previous := maskedLetterCountOf(word), ""
		for hint := range 5 {
			mask := hints.mask(hint)
			if len([]rune(mask)) != len([]rune(word)) {
				t.Fatalf("the hint %q has another length than %q", mask, word)
			}
			if shown := revealedLetterCount(mask); shown > letters/2 {
				t.Fatalf("the hint %q shows %d of the %d letters of %q", mask, shown, letters, word)
			}
			for i, character := range []rune(previous) {
				if character != '_' && []rune(mask)[i] != character {
					t.Fatalf("the hint %q takes back what %q showed", mask, previous)
				}
			}
			previous = mask
		}
	})
}

func maskedLetterCountOf(word string) int {
	count := 0
	for _, character := range word {
		if !unicode.IsSpace(character) {
			count++
		}
	}
	return count
}

// FuzzIncomingStroke checks that whatever passes as a stroke can be shown to
// others, live and to those who join late.
func FuzzIncomingStroke(f *testing.F) {
	f.Add([]byte(`{"from_x":0,"from_y":0.5,"to_x":1,"to_y":0.25,"color":"#a1B2c3","brush_size":0.01}`))
	f.Add([]byte(`{"from_x":-1,"color":"red","brush_size":1e308}`))
	f.Add([]byte(`{"from_x":1e-320,"from_y":"0","brush_size":0.2,"color":"#000000\n"}`))
	f.Fuzz(func(t *testing.T, incoming []byte) {
		var stroke DrawStroke
		if json.Unmarshal(incoming, &stroke) != nil || !stroke.valid() {
			return
		}
		if live, err := drawStrokeMessage(stroke); err != nil || !json.Valid([]byte(live)) {
			t.Fatalf("a valid stroke cannot be sent: %v", err)
		}
		message, err := canvasStateMessage(1, []DrawStroke{stroke})
		if err != nil {
			t.Fatal(err)
		}
		var canvas struct {
			Data struct{ Strokes []DrawStroke }
		}
		if err := json.Unmarshal([]byte(message), &canvas); err != nil {
			t.Fatal(err)
		}
		if late := canvas.Data.Strokes[0]; !late.valid() || math.Abs(late.FromX-stroke.FromX) > 1e-4 || math.Abs(late.ToY-stroke.ToY) > 1e-4 {
			t.Fatalf("late joiners see %+v instead of %+v", late, stroke)
		}
	})
}
