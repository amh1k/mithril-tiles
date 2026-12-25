package realtime

import (
	"errors"
	"sync"

	"mithrilTiles.abdulmoiz.net/internal/data"
)

var (
	ErrRoomNotFound = errors.New("this room does not exist; join it first")
	ErrTooManyRooms = errors.New("you have too many open rooms; leave one or try again in a minute")
	ErrServerFull   = errors.New("there is no space for another room right now; try again later")
	ErrShuttingDown = errors.New("the server is restarting; try again in a moment")
)

const (
	DefaultMaxRooms          = 1000
	DefaultMaxRoomsPerPerson = 5
)

type RoomManager struct {
	mu                     sync.Mutex
	rooms                  map[string]*Room
	gameLifecycle          GameLifecycle
	messageHistoryCapacity int
	guessProvider          GuessProvider
	drawingProvider        DrawingProvider
	roomSettings           RoomSettings
	maxRooms               int
	maxRoomsPerPerson      int
	shuttingDown           bool
}

func NewRoomManager(gameLifecycle GameLifecycle) *RoomManager {
	return NewRoomManagerWithMessageHistoryCapacity(
		gameLifecycle,
		DefaultMessageHistoryCapacity,
	)
}

func NewRoomManagerWithMessageHistoryCapacity(
	gameLifecycle GameLifecycle,
	messageHistoryCapacity int,
) *RoomManager {
	return &RoomManager{
		rooms:                  make(map[string]*Room),
		gameLifecycle:          gameLifecycle,
		messageHistoryCapacity: messageHistoryCapacity,
		guessProvider:          DeterministicGuessProvider{},
		drawingProvider:        TemplateDrawingProvider{},
		roomSettings:           DefaultRoomSettings(),
		maxRooms:               DefaultMaxRooms,
		maxRoomsPerPerson:      DefaultMaxRoomsPerPerson,
	}
}

func (rm *RoomManager) SetGuessProvider(provider GuessProvider) {
	rm.mu.Lock()
	defer rm.mu.Unlock()
	if provider == nil {
		provider = DeterministicGuessProvider{}
	}
	rm.guessProvider = provider
}

func (rm *RoomManager) SetDrawingProvider(provider DrawingProvider) {
	rm.mu.Lock()
	defer rm.mu.Unlock()
	if provider == nil {
		provider = TemplateDrawingProvider{}
	}
	rm.drawingProvider = provider
}

// SetRoomSettings changes the timings of rooms created from now on.
func (rm *RoomManager) SetRoomSettings(settings RoomSettings) {
	rm.mu.Lock()
	defer rm.mu.Unlock()
	rm.roomSettings = settings.withDefaults()
}

// SetRoomLimits caps the open rooms of the server and of each person who
// created them.
func (rm *RoomManager) SetRoomLimits(total, perPerson int) {
	rm.mu.Lock()
	defer rm.mu.Unlock()
	rm.maxRooms = total
	rm.maxRoomsPerPerson = perPerson
}

// FindRoom returns an open room without creating one.
func (rm *RoomManager) FindRoom(roomCode string) (*Room, error) {
	rm.mu.Lock()
	defer rm.mu.Unlock()
	if room := rm.openRoomLocked(roomCode); room != nil {
		return room, nil
	}
	return nil, ErrRoomNotFound
}

// CanJoin reports whether GetOrCreateRoom would currently succeed.
func (rm *RoomManager) CanJoin(roomCode string, principal data.Principal) error {
	rm.mu.Lock()
	defer rm.mu.Unlock()
	if rm.shuttingDown {
		return ErrShuttingDown
	}
	if rm.openRoomLocked(roomCode) != nil {
		return nil
	}
	return rm.checkLimitsLocked(principal)
}

// GetOrCreateRoom is for players who are about to join. A new room closes by
// itself if nobody does.
func (rm *RoomManager) GetOrCreateRoom(roomCode string, principal data.Principal) (*Room, error) {
	rm.mu.Lock()
	defer rm.mu.Unlock()
	if rm.shuttingDown {
		return nil, ErrShuttingDown
	}
	if room := rm.openRoomLocked(roomCode); room != nil {
		return room, nil
	}
	if err := rm.checkLimitsLocked(principal); err != nil {
		return nil, err
	}

	var room *Room
	var err error
	room, err = newRoom(
		roomCode,
		rm.gameLifecycle,
		func(string) { rm.removeRoom(room) },
		rm.messageHistoryCapacity,
	)
	if err != nil {
		return nil, err
	}
	room.settings = rm.roomSettings
	room.guessProvider = rm.guessProvider
	room.drawingProvider = rm.drawingProvider
	room.creator = newPrincipalScoreKey(principal)
	rm.rooms[roomCode] = room

	// Nobody else can hold the lock of a new room. Never lock another room here:
	// one that panicked may stay locked, and would block every room.
	room.mu.Lock()
	room.watchEmptyLocked()
	room.mu.Unlock()
	go room.Run()
	return room, nil
}

// openRoomLocked ignores a room that has closed but was not removed yet.
func (rm *RoomManager) openRoomLocked(roomCode string) *Room {
	room := rm.rooms[roomCode]
	if room == nil || room.ctx.Err() != nil {
		return nil
	}
	return room
}

func (rm *RoomManager) checkLimitsLocked(principal data.Principal) error {
	if len(rm.rooms) >= rm.maxRooms {
		return ErrServerFull
	}
	created := 0
	for _, room := range rm.rooms {
		if room.creator == newPrincipalScoreKey(principal) {
			created++
		}
	}
	if created >= rm.maxRoomsPerPerson {
		return ErrTooManyRooms
	}
	return nil
}

// removeRoom keeps a newer room that has replaced the given one.
func (rm *RoomManager) removeRoom(room *Room) {
	rm.mu.Lock()
	defer rm.mu.Unlock()
	if rm.rooms[room.roomCode] == room {
		delete(rm.rooms, room.roomCode)
	}
}
