package realtime

import "time"

type Message struct {
	ID        int       `json:"id"`
	From      string    `json:"from"`
	Content   string    `json:"content"`
	Timestamp time.Time `json:"timestamp"`
	Channel   string    `json:"channel"` // "global" or "private:username"

	onlyFor *principalScoreKey // the only one who may see it, see messageHidden
}

// ChatMessage and DirectMessage carry text from a player to the room loop, which
// decides who may read it.
type ChatMessage struct {
	from *Player
	text string
}

type DirectMessage struct {
	from *Player
	text string // recipient and message, see handleDirectMessage
}
