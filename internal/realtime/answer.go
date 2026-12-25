package realtime

import (
	"slices"
	"strings"
	"unicode"
)

const maxChatLength = 500 // in characters, also for guesses

// answerWords splits text into lower-case words without punctuation, so that
// "Ice-Cream!" and "ice cream" are the same answer.
func answerWords(text string) []string {
	visible := strings.Map(func(character rune) rune {
		if unicode.Is(unicode.Cf, character) {
			return -1
		}
		return unicode.ToLower(character)
	}, text)
	return strings.FieldsFunc(visible, func(character rune) bool {
		return !unicode.IsLetter(character) && !unicode.IsNumber(character) && !unicode.IsMark(character)
	})
}

func isAnswer(text, answer string) bool {
	if strings.EqualFold(strings.TrimSpace(text), strings.TrimSpace(answer)) {
		return true
	}
	words := answerWords(answer)
	return len(words) > 0 && slices.Equal(answerWords(text), words)
}

// mentionsAnswer reports whether the answer occurs in text as whole words.
func mentionsAnswer(text, answer string) bool {
	if isAnswer(text, answer) {
		return true
	}
	words := answerWords(answer)
	if len(words) == 0 { // the answer has no letters
		symbols := strings.TrimSpace(answer)
		return symbols != "" && strings.Contains(text, symbols)
	}
	for said := answerWords(text); len(said) >= len(words); said = said[1:] {
		if slices.Equal(said[:len(words)], words) {
			return true
		}
	}
	return false
}
