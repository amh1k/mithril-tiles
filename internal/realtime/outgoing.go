package realtime

// outgoingQueueSize is how many messages may wait for one connection. Strokes
// use at most half of it, because they can be sent again as a canvas_state. If a
// message that cannot be repeated does not fit, the connection is closed: the
// client reconnects and receives the current state.
const outgoingQueueSize = 256

// send queues a message without blocking and reports whether it was queued.
// Bots have no connection and receive nothing.
func (player *Player) send(message string) bool {
	if player.Type == botPlayer || player.Outgoing == nil || player.tooSlow.Load() {
		return false
	}
	select {
	case player.Outgoing <- message:
		return true
	default:
	}
	if player.tooSlow.CompareAndSwap(false, true) {
		go player.closeWith(closeTooSlow, "connection too slow")
	}
	return false
}

// sendStrokeLocked skips strokes for a player whose queue is filling up, and
// sends the whole drawing instead once the queue is empty.
func (r *Room) sendStrokeLocked(player *Player, message string) {
	if player.needsCanvas.Load() || len(player.Outgoing) >= cap(player.Outgoing)-cap(player.Outgoing)/2 {
		player.needsCanvas.Store(true)
		if len(player.Outgoing) == 0 {
			r.sendCanvasLocked(player)
		}
		return
	}
	player.send(message)
}

// resyncCanvas runs in the room loop once the writer has emptied the queue.
func (r *Room) resyncCanvas(player *Player) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if player.needsCanvas.Load() {
		r.sendCanvasLocked(player)
	}
}

func (r *Room) sendCanvasLocked(player *Player) {
	player.needsCanvas.Store(false)
	if r.RoundState != RoundStateStarted {
		return
	}
	message, err := canvasStateMessage(r.currentRoundNo, r.strokes)
	if err == nil {
		player.send(message)
	}
}
