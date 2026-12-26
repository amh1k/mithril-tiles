package realtime

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
	"mithrilTiles.abdulmoiz.net/internal/data"
)

const totalRounds = 2

type GameState string

const (
	GameStateIdle      GameState = "idle"
	GameStateStarting  GameState = "starting"
	GameStateStarted   GameState = "started"
	GameStateEnding    GameState = "ending"
	GameStateCompleted GameState = "completed"
	GameStateAbandoned GameState = "abandoned"
)

type RoundState string

type RoomSnapshot struct {
	Version    int                `json:"version"`
	RoomCode   string             `json:"room_code"`
	GameState  GameState          `json:"game_state"`
	RoundState RoundState         `json:"round_state"`
	HostID     uuid.UUID          `json:"host_id"`
	Players    []RoomPlayer       `json:"players"`
	Game       *RoomGameSnapshot  `json:"game"`
	Canvas     RoomCanvasSnapshot `json:"canvas"`
	ServerTime time.Time          `json:"server_time"`
}

type RoomPlayer struct {
	ID          uuid.UUID `json:"id"`
	Type        string    `json:"type"`
	DisplayName string    `json:"display_name"`
	AvatarURL   *string   `json:"avatar_url"`
	Score       int       `json:"score"`       // current round
	TotalScore  int       `json:"total_score"` // whole game
	IsConnected bool      `json:"is_connected"`
}

type RoomGameSnapshot struct {
	ID             uuid.UUID `json:"id"`
	WordPackID     uuid.UUID `json:"word_pack_id"`
	RoundNumber    int       `json:"round_number"`
	TotalRounds    int       `json:"total_rounds"`
	DrawerID       uuid.UUID `json:"drawer_id"`
	RoundStartedAt time.Time `json:"round_started_at"`
	RoundEndsAt    time.Time `json:"round_ends_at"`
}

type RoomCanvasSnapshot struct {
	Revision int `json:"revision"`
}

const (
	RoundStateIdle    RoundState = "idle"
	RoundStateStarted RoundState = "started"
)

type joinRequest struct {
	player *Player
	result chan error
}

const (
	GameRounds = 3
	MaxPlayers = 5
)

type AddBotCommand struct {
	RequestedBy uuid.UUID
	Profile     data.BotProfile
	Result      chan error
}
type RemoveBotCommand struct {
	RequestedBy uuid.UUID
	BotID       uuid.UUID
	Result      chan error
}
type BotRuntime struct {
	BotID   uuid.UUID
	Profile data.BotProfile
	events  chan BotEvent

	cancel context.CancelFunc
	done   chan struct{}
}

type BotActionMetadata struct {
	GameID  uuid.UUID
	RoundNo int
	BotID   uuid.UUID
}
type BotPerception struct {
	RoundNo    int
	MaskedWord string
	Strokes    []DrawStroke
}

type botEventType string

const (
	botEventMaskedWord botEventType = "masked_word"
	botEventStroke     botEventType = "stroke"
)

type BotEvent struct {
	Metadata   BotActionMetadata
	Type       botEventType
	MaskedWord string
	Stroke     *DrawStroke
}

type botActionKind string

const (
	botActionDraw  botActionKind = "draw"
	botActionGuess botActionKind = "guess"
)

type botActionCompletion struct {
	Metadata BotActionMetadata
	Kind     botActionKind
	Strokes  []DrawStroke
}
type SubmitGuessCommand struct {
	ParticipantID uuid.UUID
	Text          string
	GameID        uuid.UUID
	RoundNo       int
	currentRound  bool          // ignore GameID and RoundNo, judge by the round in progress
	handled       chan struct{} // optional, closed once the guess was judged
}
type BotBehaviorPolicy struct {
	GuessDelay         time.Duration
	MaxGuessAttempts   int
	MinRevealedLetters int
	DrawDelay          time.Duration
	MaxDrawingStrokes  int
}

type Room struct {

	// Communication channels

	join           chan joinRequest
	leave          chan *Player
	graceExpired   chan *Player     // held seat was not reclaimed in time
	broadcast      chan string      // system messages
	chat           chan ChatMessage // messages of players
	listPlayers    chan *Player
	startGame      chan gameStartCommand
	directMessage  chan DirectMessage
	correctGuesses int
	HostPlayer     *Player
	currentWord    string
	roomCode       string
	currentDrawer  *Player
	currentRoundNo int
	gameID         uuid.UUID // set once the game has started
	newGameID      uuid.UUID // the same ID, chosen before the game is saved
	wordPackID     uuid.UUID
	gameState      GameState
	RoundState     RoundState
	roundTimer     *time.Timer
	roundCancel    context.CancelFunc // stops hints
	roundStartedAt time.Time
	lastHint       string // latest guesser_word message of the round
	done           chan struct{}
	doneOnce       sync.Once
	ctx            context.Context // canceled when the room closes
	cancel         context.CancelFunc
	gameLifecycle  GameLifecycle
	settings       RoomSettings
	deleteRoom     func(roomCode string)
	creator        principalScoreKey
	emptyTimer     *time.Timer // closes a lobby without people
	restarting     atomic.Bool // closed because the server stops
	connections    atomic.Int32
	savingStart    atomic.Pointer[chan struct{}] // closed once a new game is saved or refused
	closedEmpty    atomic.Bool                   // closed by emptyTimer, so the code can be used again
	savedGameID    atomic.Pointer[uuid.UUID]     // set before the first save; readable without mu, see abandonSavedGame
	seatChanged    chan struct{}                 // wakes waitForNextRound

	//drawing
	drawStroke     chan DrawStroke
	skippedStrokes chan *Player // can take a whole drawing again, see sendStrokeLocked
	trackDrawers   map[principalScoreKey]bool

	addBot          chan AddBotCommand
	removeBot       chan RemoveBotCommand
	botAction       chan botActionCompletion
	submitGuess     chan SubmitGuessCommand
	drawingProvider DrawingProvider
	guessProvider   GuessProvider
	botVocabulary   []string // set once, before the first round

	//Scores
	// Both hold recorded game participants only, so everything in them can be saved.
	scores       map[principalScoreKey]int // current round
	globalScores map[principalScoreKey]PlayerFinalScore

	strokes []DrawStroke // drawing of the current round, for late joiners

	// State2
	players       map[*Player]bool // see seats.go
	nextSeatOrder int
	mu            sync.Mutex
	totalMessages int
	// Messages that only their author can see, see pretendBroadcast.
	hiddenMessages map[principalScoreKey]int
	startTime      time.Time

	// Message history
	messages      *RingBuffer[Message]
	messageMu     sync.Mutex
	nextMessageID int

	botRuntimes map[uuid.UUID]*BotRuntime
}

func NewRoom(roomCode string, gameLifecycle GameLifecycle, deleteRoom func(roomCode string)) (*Room, error) {
	return newRoom(
		roomCode,
		gameLifecycle,
		deleteRoom,
		DefaultMessageHistoryCapacity,
	)
}

func newRoom(
	roomCode string,
	gameLifecycle GameLifecycle,
	deleteRoom func(roomCode string),
	messageHistoryCapacity int,
) (*Room, error) {
	if gameLifecycle == nil {
		return nil, fmt.Errorf("game lifecycle is required")
	}
	return buildRoom(roomCode, gameLifecycle, deleteRoom, messageHistoryCapacity)
}

func buildRoom(
	roomCode string,
	gameLifecycle GameLifecycle,
	deleteRoom func(roomCode string),
	messageHistoryCapacity int,
) (*Room, error) {
	messages, err := NewRingBuffer[Message](messageHistoryCapacity)
	if err != nil {
		return nil, fmt.Errorf("create message history: %w", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	cr := &Room{
		ctx:             ctx,
		cancel:          cancel,
		players:         make(map[*Player]bool),
		join:            make(chan joinRequest),
		leave:           make(chan *Player),
		graceExpired:    make(chan *Player),
		broadcast:       make(chan string),
		chat:            make(chan ChatMessage),
		listPlayers:     make(chan *Player),
		startGame:       make(chan gameStartCommand),
		directMessage:   make(chan DirectMessage),
		drawStroke:      make(chan DrawStroke, 256),
		scores:          make(map[principalScoreKey]int),
		globalScores:    make(map[principalScoreKey]PlayerFinalScore),
		messages:        messages,
		hiddenMessages:  make(map[principalScoreKey]int),
		startTime:       time.Now(),
		roomCode:        roomCode,
		newGameID:       uuid.New(),
		gameState:       GameStateIdle,
		RoundState:      RoundStateIdle,
		correctGuesses:  0,
		currentRoundNo:  0,
		gameLifecycle:   gameLifecycle,
		settings:        DefaultRoomSettings(),
		done:            make(chan struct{}),
		seatChanged:     make(chan struct{}, 1),
		deleteRoom:      deleteRoom,
		addBot:          make(chan AddBotCommand, 10),
		removeBot:       make(chan RemoveBotCommand, 10),
		botAction:       make(chan botActionCompletion, 16),
		skippedStrokes:  make(chan *Player),
		submitGuess:     make(chan SubmitGuessCommand),
		drawingProvider: TemplateDrawingProvider{},
		guessProvider:   DeterministicGuessProvider{},
		botRuntimes:     make(map[uuid.UUID]*BotRuntime),
		trackDrawers:    make(map[principalScoreKey]bool),
	}

	return cr, nil
}

// NewRoomUnitTest builds a room without persistence.
func NewRoomUnitTest(roomCode string) (*Room, error) {
	return buildRoom(roomCode, nil, nil, DefaultMessageHistoryCapacity)
}

func (r *Room) Run() {
	defer r.recoverPanic("run loop")
	for {
		select {
		case request := <-r.join:
			r.handleJoin(request)

		case player := <-r.leave:
			r.handleDisconnect(player)

		case player := <-r.graceExpired:
			r.handleLeave(player)

		case message := <-r.broadcast:
			r.handleBroadcast(message)

		case chat := <-r.chat:
			r.handleChat(chat)

		case player := <-r.listPlayers:
			r.sendUserList(player)

		case dm := <-r.directMessage:
			r.handleDirectMessage(dm)

		case player := <-r.skippedStrokes:
			r.resyncCanvas(player)

		case stroke := <-r.drawStroke:
			r.handleDrawStroke(stroke)
		case command := <-r.startGame:
			r.handleStartGame(command)

		case command := <-r.addBot:
			r.handleAddBot(command)
		case command := <-r.removeBot:
			r.handleRemoveBot(command)
		case completion := <-r.botAction:
			r.handleBotActionCompletion(completion)
		case command := <-r.submitGuess:
			r.handleGuess(command)
		case <-r.done:
			return
		}
	}
}

// close must not take r.mu: it also runs after a panic that may still hold it.
// Everything the room started stops through r.done or r.ctx.
func (r *Room) close() {
	r.doneOnce.Do(func() {
		close(r.done)
		r.cancel()
	})
}
func (r *Room) handleAddBot(addBotCommand AddBotCommand) {
	r.mu.Lock()
	if r.HostPlayer == nil || addBotCommand.RequestedBy != r.HostPlayer.Principal.ID() {
		r.mu.Unlock()
		addBotCommand.Result <- ErrOnlyHostCanManageBots
		return
	}
	if r.gameState != GameStateIdle {
		r.mu.Unlock()
		addBotCommand.Result <- ErrBotsLocked
		return
	}
	if !addBotCommand.Profile.IsActive {
		r.mu.Unlock()
		addBotCommand.Result <- ErrBotUnavailable
		return
	}
	for existingPlayer := range r.players {
		if existingPlayer.Type == botPlayer && existingPlayer.Principal.ID() == addBotCommand.Profile.ID {
			r.mu.Unlock()
			addBotCommand.Result <- ErrBotAlreadyInRoom
			return
		}
		if nameKey(existingPlayer.name()) == nameKey(addBotCommand.Profile.Name) {
			r.mu.Unlock()
			addBotCommand.Result <- ErrNameInUse
			return
		}
	}
	r.mu.Unlock()
	principal := data.Principal{
		Type:       data.PrincipalBot,
		BotProfile: &addBotCommand.Profile,
	}
	player := &Player{
		Conn:       nil,
		Principal:  principal,
		LastActive: time.Now(),
		cancel:     func() {},
		Type:       botPlayer,
	}
	joinResult := make(chan error, 1)
	r.handleJoin(joinRequest{player: player, result: joinResult})
	if err := <-joinResult; err != nil {
		addBotCommand.Result <- err
		return
	}
	addBotCommand.Result <- nil
}
func (r *Room) handleRemoveBot(removeBotCommand RemoveBotCommand) {
	r.mu.Lock()
	if r.HostPlayer == nil || removeBotCommand.RequestedBy != r.HostPlayer.Principal.ID() {
		r.mu.Unlock()
		removeBotCommand.Result <- ErrOnlyHostCanManageBots
		return
	}
	if r.gameState != GameStateIdle {
		r.mu.Unlock()
		removeBotCommand.Result <- ErrBotsLocked
		return
	}

	var targetBot *Player
	for player := range r.players {
		if player.Type == botPlayer && player.Principal.ID() == removeBotCommand.BotID {
			targetBot = player
			break
		}
	}
	r.mu.Unlock()

	if targetBot == nil {
		removeBotCommand.Result <- ErrBotNotInRoom
		return
	}

	r.stopBotRuntime(targetBot.Principal.ID())
	r.handleLeave(targetBot)
	removeBotCommand.Result <- nil
}

// func runServer(code string) {
//     room, err := NewRoom(code)
//     if err != nil {
//         fmt.Printf("Failed to initialize: %v\n", err)
//         return
//     }
//     defer room.shutdown()
//     sigChan := make(chan os.Signal, 1)
//     signal.Notify(sigChan, syscall.SIGINT, syscall.SIGTERM)
//     go func() {
//         <-sigChan
//         fmt.Println("\nReceived shutdown signal")
//         room.shutdown()
//         os.Exit(0)
//     }()
//     go room.Run()

// }

func (r *Room) SubmitGuess(ctx context.Context, command SubmitGuessCommand) error {
	select {
	case r.submitGuess <- command:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	case <-r.done:
		return fmt.Errorf("room was closed")
	}
}

func (r *Room) startBotRuntimesForRound() {
	r.stopBotRuntimes()

	r.mu.Lock()
	defer r.mu.Unlock()
	if r.RoundState != RoundStateStarted {
		return
	}
	gameID := r.gameID
	roundNo := r.currentRoundNo
	word := r.currentWord
	drawerID := uuid.Nil
	if r.currentDrawer != nil {
		drawerID = r.currentDrawer.Principal.ID()
	}
	for player := range r.players {
		if player.Type != botPlayer || player.Principal.BotProfile == nil {
			continue
		}

		ctx, cancel := context.WithCancel(r.ctx)
		runtime := &BotRuntime{
			BotID:   player.Principal.ID(),
			Profile: *player.Principal.BotProfile,
			events:  make(chan BotEvent, 128),
			cancel:  cancel,
			done:    make(chan struct{}),
		}
		r.botRuntimes[runtime.BotID] = runtime
		isDrawer := runtime.BotID == drawerID
		drawerWord := ""
		vocabulary := r.botVocabulary
		if isDrawer {
			drawerWord = word
		}
		metadata := BotActionMetadata{GameID: gameID, RoundNo: roundNo, BotID: runtime.BotID}
		r.goSafe("bot runtime", func() { r.runBotRuntime(ctx, runtime, metadata, isDrawer, drawerWord, vocabulary) })
	}
}

func (r *Room) runBotRuntime(ctx context.Context, runtime *BotRuntime, metadata BotActionMetadata, isDrawer bool, word string, vocabulary []string) {
	defer close(runtime.done)
	if !isDrawer {
		r.runGuesserRuntime(ctx, runtime, metadata, vocabulary)
		return
	}
	policy := behaviorPolicyFor(runtime.Profile)

	timer := time.NewTimer(policy.DrawStartDelay)
	defer timer.Stop()

	select {
	case <-ctx.Done():
		return
	case <-r.done:
		return
	case <-timer.C:
	}

	strokes := r.planBotDrawing(ctx, DrawingInput{Word: word, Profile: runtime.Profile})
	for _, stroke := range limitDrawingStrokes(strokes, policy.MaxDrawingStrokes) {
		completion := botActionCompletion{
			Metadata: metadata,
			Kind:     botActionDraw,
			Strokes:  []DrawStroke{stroke},
		}
		select {
		case r.botAction <- completion:
		case <-ctx.Done():
			return
		case <-r.done:
			return
		default:
			return
		}

		timer := time.NewTimer(policy.DrawStrokeDelay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-r.done:
			timer.Stop()
			return
		case <-timer.C:
		}
	}
}

// planBotDrawing uses the built-in drawings if the provider has no usable plan.
func (r *Room) planBotDrawing(ctx context.Context, input DrawingInput) []DrawStroke {
	strokes, err := r.drawingProvider.Plan(ctx, input)
	if err == nil && validBotDrawing(strokes) {
		return strokes
	}
	r.logBotFallback(ctx, "drawing", err)
	strokes, _ = TemplateDrawingProvider{}.Plan(ctx, input)
	return strokes
}

// chooseBotGuess uses the built-in guesses if the provider has no usable one.
func (r *Room) chooseBotGuess(ctx context.Context, input GuessInput, attempted map[string]struct{}) string {
	reply, err := r.guessProvider.Guess(ctx, input)
	if err == nil {
		if guess := validProviderGuess(input.MaskedWord, reply, attempted); guess != "" {
			return guess
		}
	}
	r.logBotFallback(ctx, "guess", err)
	guess, _ := DeterministicGuessProvider{}.Guess(ctx, input)
	return validProviderGuess(input.MaskedWord, guess, attempted)
}

// logBotFallback must not log words or replies. The limiter reports its limits
// itself, and a canceled call only means that the round is over.
func (r *Room) logBotFallback(ctx context.Context, action string, err error) {
	if err != nil && ctx.Err() == nil && !errors.Is(err, errProviderLimit) {
		slog.Warn("AI provider failed; bot uses the built-in fallback", "room_code", r.roomCode, "action", action, "error", err)
	}
}

func (r *Room) runGuesserRuntime(ctx context.Context, runtime *BotRuntime, metadata BotActionMetadata, vocabulary []string) {
	perception := BotPerception{RoundNo: metadata.RoundNo}
	policy := behaviorPolicyFor(runtime.Profile)
	attempted := make(map[string]struct{})
	attempts := 0
	for {
		select {
		case <-ctx.Done():
			return
		case <-r.done:
			return
		case event := <-runtime.events:
			if event.Metadata != metadata {
				continue
			}
			switch event.Type {

			case botEventMaskedWord:
				perception.MaskedWord = event.MaskedWord
				if attempts >= policy.MaxGuessAttempts || revealedLetterCount(perception.MaskedWord) < requiredRevealedLetters(perception.MaskedWord, policy.MinRevealedLetters) {
					continue
				}
				input := GuessInput{
					RoundNo:         perception.RoundNo,
					MaskedWord:      perception.MaskedWord,
					Strokes:         append([]DrawStroke(nil), perception.Strokes...),
					PreviousGuesses: attemptedGuesses(attempted),
					Vocabulary:      vocabulary,
				}
				guess := r.chooseBotGuess(ctx, input, attempted)
				if guess == "" {
					continue
				}

				timer := time.NewTimer(policy.GuessDelay)
				select {
				case <-ctx.Done():
					timer.Stop()
					return
				case <-r.done:
					timer.Stop()
					return
				case <-timer.C:
				}

				attempted[guess] = struct{}{}
				attempts++
				handled := make(chan struct{})
				err := r.SubmitGuess(ctx, SubmitGuessCommand{
					ParticipantID: runtime.BotID,
					Text:          guess,
					GameID:        metadata.GameID,
					RoundNo:       metadata.RoundNo,
					handled:       handled,
				})
				if err != nil {
					return
				}
				select {
				case <-handled:
				case <-r.done:
				}
				if ctx.Err() != nil { // the guess was correct or the round is over
					return
				}
			case botEventStroke:
				if event.Stroke == nil {
					continue
				}
				perception.Strokes = append(perception.Strokes, *event.Stroke)
				if len(perception.Strokes) > 512 {
					perception.Strokes = perception.Strokes[len(perception.Strokes)-512:]
				}
			}
		}
	}
}

func (r *Room) handleBotActionCompletion(completion botActionCompletion) {
	r.mu.Lock()
	if completion.Metadata.GameID != r.gameID ||
		completion.Metadata.RoundNo != r.currentRoundNo ||
		r.RoundState != RoundStateStarted {
		r.mu.Unlock()
		return
	}
	if _, exists := r.botRuntimes[completion.Metadata.BotID]; !exists {
		r.mu.Unlock()
		return
	}

	isDrawer := r.currentDrawer != nil && r.currentDrawer.Principal.ID() == completion.Metadata.BotID
	if (completion.Kind == botActionDraw) != isDrawer {
		r.mu.Unlock()
		return
	}
	if completion.Kind != botActionDraw || !validBotDrawing(completion.Strokes) {
		r.mu.Unlock()
		return
	}

	drawerName := r.currentDrawer.name()
	roomCode := r.roomCode
	r.mu.Unlock()

	for _, stroke := range completion.Strokes {
		stroke.ActorID = completion.Metadata.BotID
		stroke.From = drawerName
		stroke.RoomCode = roomCode
		r.handleDrawStroke(stroke)
	}
}

func (r *Room) stopBotRuntime(botID uuid.UUID) {
	r.mu.Lock()
	runtime := r.botRuntimes[botID]
	delete(r.botRuntimes, botID)
	r.mu.Unlock()
	if runtime != nil {
		runtime.cancel()
	}
}

func (r *Room) stopBotRuntimes() {
	r.mu.Lock()
	runtimes := r.botRuntimes
	r.botRuntimes = make(map[uuid.UUID]*BotRuntime)
	r.mu.Unlock()
	for _, runtime := range runtimes {
		runtime.cancel()
	}
}
