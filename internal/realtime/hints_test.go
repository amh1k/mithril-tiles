package realtime

import (
	"strings"
	"testing"
	"time"
)

func TestWordHintsStayWithinCapAndOnlyAddLetters(t *testing.T) {
	for word, maxRevealed := range map[string]int{
		"":              0,
		"a":             0,
		"ox":            1,
		"cat":           1,
		"tree":          2,
		"house":         2,
		"ice cream":     4,
		"кіт":           1,
		"żółw":          2,
		"New York City": 4,
	} {
		for range 20 { // the reveal order is random
			hints := newWordHints(word)
			previous := strings.Repeat("_", len([]rune(word)))
			for i := range 5 {
				masked := hints.mask(i)
				if !matchesMask(masked, word) {
					t.Fatalf("mask %q does not match %q", masked, word)
				}
				for position, character := range []rune(word) {
					shown := []rune(masked)[position]
					if (character == ' ') != (shown == ' ') {
						t.Fatalf("spaces of %q are not visible in %q", word, masked)
					}
					before := []rune(previous)[position]
					if before != '_' && before != shown {
						t.Fatalf("hint %q hid a letter shown in %q", masked, previous)
					}
				}
				if got := revealedLetterCount(masked); got > maxRevealed {
					t.Fatalf("%q reveals %d letters, want at most %d", masked, got, maxRevealed)
				}
				previous = masked
			}
			if got := revealedLetterCount(previous); got != maxRevealed {
				t.Fatalf("last hint for %q reveals %d letters, want %d", word, got, maxRevealed)
			}
		}
	}
}

func TestProviderGuessMatchingCountsRunes(t *testing.T) {
	if got := validProviderGuess("ż__w", "Żółw", nil); got != "żółw" {
		t.Fatalf("expected non-ASCII guess to match its mask, got %q", got)
	}
	// Same byte length as the mask, but fewer letters.
	if got := validProviderGuess("____", "żó", nil); got != "" {
		t.Fatalf("expected guess with the wrong letter count to be rejected, got %q", got)
	}
	if got := deterministicTemplateGuess("t__e", nil); got != "tree" {
		t.Fatalf("expected template guess tree, got %q", got)
	}
}

func TestRequiredRevealedLettersNeverExceedsWhatHintsShow(t *testing.T) {
	for masked, want := range map[string]int{"___": 1, "____": 2, "________": 3, "": 0} {
		if got := requiredRevealedLetters(masked, 3); got != want {
			t.Fatalf("required letters for %q = %d, want %d", masked, got, want)
		}
	}
}

func TestRoomSettingsDefaultsAndScoring(t *testing.T) {
	settings := RoomSettings{RoundDuration: 1500 * time.Millisecond}.withDefaults()
	if got := settings.roundSeconds(); got != 2 {
		t.Fatalf("stored duration = %d, want 2", got)
	}
	if settings.ReconnectGrace != 20*time.Second || settings.SaveRetry.MaxAttempts != 4 {
		t.Fatalf("missing settings were not defaulted: %+v", settings)
	}
	for elapsed, want := range map[time.Duration]int{0: 5, 10 * time.Second: 3, 30 * time.Second: 2, 50 * time.Second: 1} {
		if got := settings.pointsAfter(elapsed); got != want {
			t.Fatalf("points after %s = %d, want %d", elapsed, got, want)
		}
	}
}
