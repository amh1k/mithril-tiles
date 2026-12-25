package realtime

import (
	"context"
	"encoding/json"
	"math/rand"
	"strings"
	"time"
	"unicode"
)

// hintReveals is how many letters each successive hint shows, before the cap.
var hintReveals = []int{1, 3, 4}

// wordHints produces progressively more revealed masks of one word. Letters are
// revealed in a fixed random order, so a later hint never hides an earlier one.
type wordHints struct {
	word    []rune
	letters []int // positions of non-space runes, in reveal order
}

func newWordHints(word string) wordHints {
	hints := wordHints{word: []rune(strings.TrimSpace(word))}
	for i, character := range hints.word {
		if !unicode.IsSpace(character) {
			hints.letters = append(hints.letters, i)
		}
	}
	rand.Shuffle(len(hints.letters), func(i, j int) {
		hints.letters[i], hints.letters[j] = hints.letters[j], hints.letters[i]
	})
	return hints
}

// maxRevealedLetters keeps at least half of the letters, rounded up, hidden.
func maxRevealedLetters(letterCount int) int {
	return letterCount / 2
}

// mask returns the word as shown by the hint with the given index.
func (h wordHints) mask(hint int) string {
	reveal := hintReveals[min(hint, len(hintReveals)-1)]
	reveal = min(reveal, maxRevealedLetters(len(h.letters)))

	masked := make([]rune, len(h.word))
	for i, character := range h.word {
		masked[i] = '_'
		if unicode.IsSpace(character) {
			masked[i] = ' '
		}
	}
	for _, position := range h.letters[:reveal] {
		masked[position] = h.word[position]
	}
	return string(masked)
}

// matchesMask reports whether guess fits a masked word, ignoring case. Masks
// show spaces, so a hidden letter cannot be one.
func matchesMask(maskedWord, guess string) bool {
	mask := []rune(strings.ToLower(maskedWord))
	letters := []rune(strings.ToLower(guess))
	if len(mask) != len(letters) {
		return false
	}
	for i := range mask {
		if mask[i] == '_' && unicode.IsSpace(letters[i]) || mask[i] != '_' && mask[i] != letters[i] {
			return false
		}
	}
	return true
}

// maskedLetterCount counts the letters of a masked word, hidden or not.
func maskedLetterCount(maskedWord string) int {
	return len([]rune(strings.ReplaceAll(maskedWord, " ", "")))
}

func guesserWordMessage(maskedWord string, roundNumber int) (string, error) {
	payload := struct {
		Type string `json:"type"`
		Data struct {
			RoundNumber int    `json:"round_number"`
			Word        string `json:"word"`
		} `json:"data"`
	}{Type: "guesser_word"}
	payload.Data.RoundNumber = roundNumber
	payload.Data.Word = maskedWord
	encoded, err := json.Marshal(payload)
	return string(encoded), err
}

func (r *Room) sendGuesserWord(word string, roundNumber int, ctx context.Context) {
	hints := newWordHints(word)
	startedAt := time.Now()
	for i, offset := range r.settings.HintTimes {
		timer := time.NewTimer(time.Until(startedAt.Add(offset)))
		select {
		case <-timer.C:
		case <-ctx.Done():
			timer.Stop()
			return
		case <-r.done:
			timer.Stop()
			return
		}
		masked := hints.mask(i)
		message, err := guesserWordMessage(masked, roundNumber)
		if err != nil {
			continue
		}
		r.publishHint(message, roundNumber)
		r.publishMaskedWordToGuessers(masked, roundNumber)
	}
}

// publishHint sends a hint to everyone but the drawer and keeps it for players
// who join later in the round.
func (r *Room) publishHint(message string, roundNumber int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.RoundState != RoundStateStarted || r.currentRoundNo != roundNumber {
		return
	}
	r.lastHint = message
	for _, player := range r.connectedPlayersLocked() {
		if !samePlayer(player, r.currentDrawer) {
			player.send(message)
		}
	}
}

// requiredRevealedLetters lowers a bot's threshold for short words, whose hints
// never reveal enough letters to reach it.
func requiredRevealedLetters(maskedWord string, minimum int) int {
	return min(minimum, maxRevealedLetters(maskedLetterCount(maskedWord)))
}
