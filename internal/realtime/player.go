package realtime

import (
	"context"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	"mithrilTiles.abdulmoiz.net/internal/data"
)

type playerType string

const (
	humanPlayer playerType = "human"
	botPlayer   playerType = "bot"
)

// Close codes after which a client must not reconnect by itself.
const (
	closeSessionReplaced websocket.StatusCode = 4001
	closeRoomFull        websocket.StatusCode = 4002
	closePlayerQuit      websocket.StatusCode = 4003
	closeRoomClosed      websocket.StatusCode = 4004
)

// closeTooSlow asks the client to reconnect and catch up.
const closeTooSlow websocket.StatusCode = 4008

type Player struct {
	Type         playerType
	Conn         *websocket.Conn
	Principal    data.Principal //Contains guest or user info
	Outgoing     chan string    // Buffered channel for writes
	LastActive   time.Time      // For idle detection
	MessagesSent int            // Statistics
	MessagesRecv int
	Mu           sync.Mutex // Protects stats fields
	cancel       context.CancelFunc
	leaveOnce    sync.Once   // so that player is  unregistered only once
	quit         atomic.Bool // left on purpose, so the seat is not held
	replaced     atomic.Bool // a newer connection has the seat
	tooSlow      atomic.Bool // the queue overflowed, the connection is closing
	needsCanvas  atomic.Bool // strokes were skipped, see sendStrokeLocked

	// Seat state, protected by Room.mu.
	seatOrder      int
	label          string // see name; set once, before the player is seated
	disconnected   bool   // seat is held for a reconnect
	disconnectedAt time.Time
	graceTimer     *time.Timer
}

func (p *Player) cancelConnection() {
	if p.cancel != nil {
		p.cancel()
	}
}

// closeWith tells the client why the connection ends. It waits for the closing
// handshake, so the room loop must not call it directly.
func (p *Player) closeWith(code websocket.StatusCode, reason string) {
	if p.Conn != nil {
		_ = p.Conn.Close(code, reason)
	}
	// Canceling earlier would cut the connection before the code is delivered.
	p.cancelConnection()
}

func (p *Player) unregister(room *Room) {
	p.leaveOnce.Do(func() {
		select {
		case room.leave <- p:
		case <-room.done:
		}
	})
}
