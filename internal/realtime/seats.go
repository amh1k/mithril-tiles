package realtime

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/google/uuid"
	"mithrilTiles.abdulmoiz.net/internal/data"
)

// A seat belongs to a principal, not to a connection. The *Player in r.players
// is the seat's current connection: a newer connection of the same principal
// replaces it, and a dropped one keeps the seat for the reconnect grace period.
// Seats change in the room loop only.

var ErrRoomFull = errors.New("room is full")

func (r *Room) handleJoin(request joinRequest) {
	player := request.player
	key := newPrincipalScoreKey(player.Principal)

	r.mu.Lock()
	if r.ctx.Err() != nil {
		r.mu.Unlock()
		request.result <- ErrRoomClosed
		return
	}
	var previous *Player
	if key.ID != uuid.Nil {
		previous = r.seatLocked(key)
	}
	if previous == nil && len(r.players) >= MaxPlayers {
		released := r.releasableSeatLocked()
		r.mu.Unlock()
		if released == nil {
			request.result <- ErrRoomFull
			return
		}
		r.handleLeave(released)
		r.mu.Lock()
	}

	if previous != nil {
		r.vacateLocked(previous)
		player.seatOrder = previous.seatOrder
		// A new name could tell the others the word, so it has to wait for the
		// next game.
		if r.gameState != GameStateIdle || player.name() == cleanText(previous.Principal.DisplayName()) {
			player.label = previous.label
		}
		if samePlayer(r.HostPlayer, player) {
			r.HostPlayer = player
		}
	} else {
		r.nextSeatOrder++
		player.seatOrder = r.nextSeatOrder
	}
	if player.label == "" {
		r.assignLabelLocked(player)
	}
	r.players[player] = true
	if samePlayer(r.currentDrawer, player) {
		r.currentDrawer = player
	}
	if r.HostPlayer == nil && player.Type != botPlayer {
		r.HostPlayer = player
	}
	r.watchEmptyLocked()
	r.mu.Unlock()

	if previous != nil {
		previous.replaced.Store(true)
		r.goSafe("close replaced connection", func() {
			previous.closeWith(closeSessionReplaced, "session replaced")
		})
	}
	select {
	case r.seatChanged <- struct{}{}:
	default:
	}
	player.markActive()
	r.sendHistory(player, 10)
	if previous == nil {
		r.handleBroadcast(fmt.Sprintf("*** %s joined the room ***\n", player.name()))
	}
	r.mu.Lock()
	r.broadcastSnapshotLocked()
	r.sendCatchUpLocked(player)
	r.mu.Unlock()
	request.result <- nil
}

// sendCatchUpLocked gives a player who joins during a round the drawing so far
// and the word as far as they may know it. It must follow a snapshot, on which
// clients reset their round state.
func (r *Room) sendCatchUpLocked(player *Player) {
	if r.RoundState != RoundStateStarted {
		return
	}
	r.sendCanvasLocked(player)
	if samePlayer(player, r.currentDrawer) {
		r.sendDrawerWordLocked()
	} else if r.lastHint != "" {
		player.send(r.lastHint)
	}
}

// handleDisconnect reacts to a closed connection. Players who quit leave at
// once, everyone else may come back within the grace period.
func (r *Room) handleDisconnect(player *Player) {
	r.mu.Lock()
	if !r.players[player] || player.disconnected {
		r.mu.Unlock()
		return // replaced or already handled
	}
	if player.Type == botPlayer || player.quit.Load() {
		r.mu.Unlock()
		r.handleLeave(player)
		return
	}
	player.disconnected = true
	player.disconnectedAt = time.Now()
	player.graceTimer = r.afterSafe(r.settings.ReconnectGrace, "reconnect grace", func() {
		select {
		case r.graceExpired <- player:
		case <-r.done:
		}
	})
	r.broadcastSnapshotLocked()
	r.mu.Unlock()
	player.cancelConnection()
}

// handleLeave gives up a seat for good.
func (r *Room) handleLeave(player *Player) {
	r.mu.Lock()
	if !r.players[player] {
		r.mu.Unlock()
		return
	}
	r.vacateLocked(player)
	if samePlayer(r.HostPlayer, player) {
		r.HostPlayer = r.nextHostLocked()
	}
	r.watchEmptyLocked()
	roundNumber := r.currentRoundNo
	drawerLeft := r.RoundState == RoundStateStarted && samePlayer(r.currentDrawer, player)
	everyoneLeft := r.gameState == GameStateStarted && !r.hasHumansLocked()
	r.broadcastSnapshotLocked()
	r.mu.Unlock()

	if !player.quit.Load() { // otherwise the reader closes it with a reason
		player.cancelConnection()
	}
	r.handleBroadcast(fmt.Sprintf("*** %s left the room ***\n", player.name()))
	switch {
	case everyoneLeft:
		r.goSafe("game abandon", func() { r.abandonGame(abandonedNoPlayers, GameStateStarted) })
	case drawerLeft:
		r.handleBroadcast("The drawer left. The round ends early.")
		r.goSafe("round end", func() { r.endRound(roundNumber) })
	}
}

// isEmptyLocked reports whether this is a lobby where nobody but bots has a
// seat. Once a game has started, the game decides when the room closes.
func (r *Room) isEmptyLocked() bool {
	return r.gameState == GameStateIdle && !r.hasHumansLocked()
}

// watchEmptyLocked must run after every change to isEmptyLocked.
func (r *Room) watchEmptyLocked() {
	switch {
	case r.isEmptyLocked() && r.emptyTimer == nil:
		r.emptyTimer = r.afterSafe(r.settings.EmptyRoomGrace, "empty room", r.closeIfEmpty)
	case !r.isEmptyLocked() && r.emptyTimer != nil:
		r.emptyTimer.Stop()
		r.emptyTimer = nil
	}
}

// closeIfEmpty closes under the lock that handleJoin takes, so a player either
// gets a seat first or is told that the room is closed.
func (r *Room) closeIfEmpty() {
	r.mu.Lock()
	empty := r.isEmptyLocked()
	if empty {
		r.closedEmpty.Store(true)
		r.close()
	}
	r.mu.Unlock()
	if !empty {
		return
	}
	if r.deleteRoom != nil {
		r.deleteRoom(r.roomCode)
	}
	ctx, cancel := context.WithTimeout(context.Background(), r.settings.StartTimeout)
	defer cancel()
	r.abandonSavedGame(ctx) // of a start that failed without a clear answer
}

func (r *Room) vacateLocked(player *Player) {
	delete(r.players, player)
	if player.graceTimer != nil {
		player.graceTimer.Stop()
	}
}

// releasableSeatLocked returns the seat a new player may take in a full lobby:
// that of whoever has been disconnected for longest.
func (r *Room) releasableSeatLocked() *Player {
	if r.gameState != GameStateIdle {
		return nil
	}
	var released *Player
	for _, player := range r.seatsLocked() {
		if player.disconnected && (released == nil || player.disconnectedAt.Before(released.disconnectedAt)) {
			released = player
		}
	}
	return released
}

// nextHostLocked picks the connected human who has been here longest.
func (r *Room) nextHostLocked() *Player {
	for _, player := range r.connectedPlayersLocked() {
		if player.Type != botPlayer {
			return player
		}
	}
	return nil
}

func samePlayer(a, b *Player) bool {
	return a != nil && b != nil &&
		newPrincipalScoreKey(a.Principal) == newPrincipalScoreKey(b.Principal)
}

// seatLocked returns the player holding the seat of a principal, if any.
func (r *Room) seatLocked(key principalScoreKey) *Player {
	for player := range r.players {
		if newPrincipalScoreKey(player.Principal) == key {
			return player
		}
	}
	return nil
}

// seatsLocked returns everyone with a seat, connected or not, in joining order.
func (r *Room) seatsLocked() []*Player {
	players := make([]*Player, 0, len(r.players))
	for player := range r.players {
		players = append(players, player)
	}
	slices.SortFunc(players, func(a, b *Player) int { return cmp.Compare(a.seatOrder, b.seatOrder) })
	return players
}

func (r *Room) connectedPlayersLocked() []*Player {
	return slices.DeleteFunc(r.seatsLocked(), func(player *Player) bool { return player.disconnected })
}

func (r *Room) principalsLocked() []data.Principal {
	principals := make([]data.Principal, 0, len(r.players))
	for _, player := range r.seatsLocked() {
		principals = append(principals, player.Principal)
	}
	return principals
}

func (r *Room) hasHumansLocked() bool {
	for player := range r.players {
		if player.Type != botPlayer {
			return true
		}
	}
	return false
}
