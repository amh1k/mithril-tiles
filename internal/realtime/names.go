package realtime

import (
	"fmt"
	"strings"
	"unicode"
)

// systemName is reserved for messages of the room itself.
const systemName = "system"

const (
	zeroWidthNonJoiner = '\u200c'
	zeroWidthJoiner    = '\u200d' // part of many emoji
)

// cleanText makes text from a player safe to show within one line: line breaks
// and control characters become spaces, and characters that are invisible or
// reorder the text around them are removed.
func cleanText(text string) string {
	return strings.TrimSpace(strings.Map(func(character rune) rune {
		switch {
		case character == zeroWidthJoiner || character == zeroWidthNonJoiner:
			return character
		case unicode.IsControl(character), unicode.In(character, unicode.Zl, unicode.Zp):
			return ' '
		case unicode.Is(unicode.Cf, character):
			return -1
		}
		return character
	}, text))
}

// nameKey is equal for names that look the same or differ only in case.
func nameKey(name string) string {
	visible := strings.Map(func(character rune) rune {
		if unicode.Is(unicode.Cf, character) {
			return -1
		}
		return unicode.ToLower(character)
	}, name)
	return strings.Join(strings.Fields(visible), " ")
}

// name is what other players see. It is unique in the room once the player has
// a seat, while the principal keeps its original name.
func (p *Player) name() string {
	if p.label != "" {
		return p.label
	}
	name := cleanText(p.Principal.DisplayName())
	if nameKey(name) == "" {
		return "Player"
	}
	return name
}

// chatName cannot be mistaken for the end of the name in "[name]: text".
func (p *Player) chatName() string {
	return strings.NewReplacer("[", "(", "]", ")").Replace(p.name())
}

// goesBy reports whether the player is shown under their own name, possibly with
// a number added.
func (p *Player) goesBy(name string) bool {
	return strings.HasPrefix(p.name(), name)
}

// neutralName replaces a name that would tell the others the word.
func neutralName(word string) string {
	if mentionsAnswer("Player", word) {
		return "Guest"
	}
	return "Player"
}

// assignLabelLocked must run before the player is seated.
func (r *Room) assignLabelLocked(player *Player) {
	taken := map[string]bool{systemName: true}
	for other := range r.players {
		taken[nameKey(other.name())] = true
	}
	name := player.name()
	if r.RoundState == RoundStateStarted && mentionsAnswer(name, r.currentWord) {
		name = neutralName(r.currentWord)
	}
	label := name
	for n := 2; taken[nameKey(label)]; n++ {
		label = fmt.Sprintf("%s (%d)", name, n)
	}
	player.label = label
}
