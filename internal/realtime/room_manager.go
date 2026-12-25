package realtime

import (
	"fmt"
	"sync"
)

type RoomManager struct {
	mu                     sync.Mutex
	rooms                  map[string]*Room
	gameLifecycle          GameLifecycle
	messageHistoryCapacity int
	guessProvider          GuessProvider
	drawingProvider        DrawingProvider
	roomSettings           RoomSettings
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

func (rm *RoomManager) GetOrCreateRoom(roomCode string) (*Room, error) {
	rm.mu.Lock()
	defer rm.mu.Unlock()

	room, exists := rm.rooms[roomCode]
	if exists {
		return room, nil
	}

	room, err := newRoom(
		roomCode,
		rm.gameLifecycle,
		rm.DeleteRoom,
		rm.messageHistoryCapacity,
	) //main way though which we are able to manipulate database in realtime
	if err != nil {
		return nil, err
	}
	room.settings = rm.roomSettings
	room.guessProvider = rm.guessProvider
	room.drawingProvider = rm.drawingProvider
	rm.rooms[roomCode] = room
	err = fmt.Errorf("Room capacity filled to the brim")
	if !room.canJoin() {
		return nil, err
	}

	go room.Run()
	// if len(room.players)

	return room, nil
}

func (rm *RoomManager) DeleteRoom(roomCode string) {
	rm.mu.Lock()
	defer rm.mu.Unlock()

	delete(rm.rooms, roomCode)
}
