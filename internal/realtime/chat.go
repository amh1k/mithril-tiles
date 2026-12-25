package realtime

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/time/rate"
)

const (
	// maxIncomingBytes fits a chat message of the maximum length even if every
	// character is escaped.
	maxIncomingBytes = 8 << 10

	chatNoticeInterval = 3 * time.Second
)

var errFlooding = errors.New("too many messages")

// messageLimits belong to one connection. Strokes and chat over their limit are
// skipped; a client far beyond both is disconnected.
type messageLimits struct {
	total   *rate.Limiter
	strokes *rate.Limiter
	chat    *rate.Limiter
	notices *rate.Limiter
}

func newMessageLimits() messageLimits {
	return messageLimits{
		total:   rate.NewLimiter(300, 1500),
		strokes: rate.NewLimiter(120, 240),
		chat:    rate.NewLimiter(5, 10),
		notices: rate.NewLimiter(rate.Every(chatNoticeInterval), 1),
	}
}

// acceptChat checks a chat message or command against the limits of the
// connection, telling the player now and then why messages are missing.
func (player *Player) acceptChat(limits messageLimits, text string) bool {
	problem := ""
	switch {
	case !limits.chat.Allow():
		problem = "You are sending messages too quickly. Some were not sent.\n"
	case utf8.RuneCountInString(text) > maxChatLength:
		problem = fmt.Sprintf("Messages can have at most %d characters.\n", maxChatLength)
	default:
		return true
	}
	if limits.notices.Allow() {
		player.send(problem)
	}
	return false
}

func (r *Room) handleChat(chat ChatMessage) {
	r.mu.Lock()
	verdict := r.screenLocked(chat.from, chat.text)
	r.mu.Unlock()

	line := fmt.Sprintf("[%s]: %s\n", chat.from.chatName(), chat.text)
	switch verdict {
	case messageAllowed:
		r.handleBroadcast(line)
	case messageHidden:
		r.pretendBroadcast(chat.from, line)
	}
}

type messageVerdict int

const (
	messageHandled messageVerdict = iota // nothing more to do
	messageAllowed
	messageHidden // show it to its author only
)

// screenLocked keeps the word out of messages during a round. Someone who may
// still guess scores with a short message that contains the word. If the message
// is too long for a guess, or its author joined too late to score, they see it as
// if it had been sent, because any other reaction would confirm the word.
func (r *Room) screenLocked(from *Player, text string) messageVerdict {
	switch {
	case !r.players[from]:
		return messageHandled
	case r.RoundState != RoundStateStarted:
		return messageAllowed
	case samePlayer(r.currentDrawer, from):
		from.send("You are drawing. You can chat again when the round ends.\n")
		return messageHandled
	case !mentionsAnswer(text, r.currentWord):
		return messageAllowed
	}
	score, eligible := r.scores[newPrincipalScoreKey(from.Principal)]
	switch {
	case !eligible:
		return messageHidden
	case score > 0:
		from.send("You already guessed the word. Please keep it secret until the round ends.\n")
	case !isGuessLength(text, r.currentWord):
		return messageHidden
	default:
		r.awardGuessLocked(from)
	}
	return messageHandled
}

// handleDirectMessage reads "name text" or "\"name\" text". Without quotes the
// longest matching name wins, because names may contain spaces.
func (r *Room) handleDirectMessage(dm DirectMessage) {
	r.mu.Lock()
	defer r.mu.Unlock()

	name, text, matches := r.findRecipientLocked(dm.text)
	switch {
	case name == "" || text == "":
		dm.from.send("Usage: /msg <username> <message>\n")
		return
	case len(matches) == 0:
		dm.from.send(fmt.Sprintf("User '%s' not found\n", name))
		return
	case len(matches) > 1:
		dm.from.send(fmt.Sprintf("Several players are called '%s'. Use the name shown in the player list.\n", name))
		return
	}
	recipient := matches[0]
	if recipient.Type == botPlayer {
		dm.from.send(fmt.Sprintf("%s is a bot and cannot read messages\n", recipient.name()))
		return
	}

	verdict := r.screenLocked(dm.from, text)
	if verdict == messageHandled {
		return
	}
	reached := !recipient.tooSlow.Load()
	if verdict == messageAllowed {
		reached = recipient.send(fmt.Sprintf("[From %s]: %s\n", dm.from.chatName(), text))
	}
	if !reached {
		dm.from.send(fmt.Sprintf("%s could not be reached\n", recipient.name()))
		return
	}
	if verdict == messageAllowed {
		recipient.Mu.Lock()
		recipient.MessagesSent++
		recipient.Mu.Unlock()
	}
	dm.from.send(fmt.Sprintf("Message sent to %s\n", recipient.name()))
}

func (r *Room) findRecipientLocked(input string) (name, text string, matches []*Player) {
	if quoted, isQuoted := strings.CutPrefix(input, `"`); isQuoted {
		name, text, _ = strings.Cut(quoted, `"`)
		return strings.TrimSpace(name), strings.TrimSpace(text), r.playersCalledLocked(name)
	}
	words := strings.Fields(input)
	if len(words) < 2 {
		return "", "", nil
	}
	for count := len(words) - 1; count > 0; count-- {
		name = strings.Join(words[:count], " ")
		if matches = r.playersCalledLocked(name); len(matches) > 0 {
			return name, strings.Join(words[count:], " "), matches
		}
	}
	return words[0], strings.Join(words[1:], " "), nil
}

// playersCalledLocked prefers the names shown in the room, which are unique, to
// the original ones. An original name that is not shown matches nobody, because
// it may be the word.
func (r *Room) playersCalledLocked(name string) []*Player {
	key := nameKey(name)
	var matches []*Player
	for _, player := range r.connectedPlayersLocked() {
		if nameKey(player.name()) == key {
			return []*Player{player}
		}
		if original := cleanText(player.Principal.DisplayName()); nameKey(original) == key && player.goesBy(original) {
			matches = append(matches, player)
		}
	}
	return matches
}

// handleCommand returns an error if the connection should end.
func handleCommand(ctx context.Context, player *Player, room *Room, input string) error {
	command, argument, _ := strings.Cut(input, " ")
	argument = strings.TrimSpace(argument)

	switch command {
	case "/players":
		return deliver(ctx, room, room.listPlayers, player)

	case "/stats":
		player.Mu.Lock()
		stats := "Your Stats:\n"
		stats += fmt.Sprintf("  Messages sent: %d\n", player.MessagesSent)
		stats += fmt.Sprintf("  Messages received: %d\n", player.MessagesRecv)
		stats += fmt.Sprintf("  Last active: %s ago\n",
			time.Since(player.LastActive).Round(time.Second))
		player.Mu.Unlock()
		player.send(stats)

	case "/msg":
		return deliver(ctx, room, room.directMessage, DirectMessage{from: player, text: argument})

	case "/history":
		count := 20
		if argument != "" {
			if _, err := fmt.Sscanf(argument, "%d", &count); err != nil {
				player.send("Usage: /history [count]\n")
				return nil
			}
		}
		room.sendHistory(player, min(count, 100))

	case "/quit":
		// Written directly, because the queue is not flushed before closing.
		_ = player.write(ctx, "Goodbye!\n", room.settings.WriteTimeout)
		player.quit.Store(true)
		player.unregister(room)
		player.closeWith(closePlayerQuit, "player quit")
		return errPlayerQuit

	case "/guess":
		if argument == "" {
			player.send("Usage: /guess <word>\n")
			return nil
		}
		return room.SubmitGuess(context.WithoutCancel(ctx), SubmitGuessCommand{
			ParticipantID: player.Principal.ID(),
			Text:          argument,
			currentRound:  true,
		})

	default:
		player.send(fmt.Sprintf("Unknown: %s\n", command))
	}
	return nil
}
