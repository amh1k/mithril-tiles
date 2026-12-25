package realtime

import "time"

// RetryPolicy controls how often a failed save is repeated before giving up.
type RetryPolicy struct {
	MaxAttempts    int
	AttemptTimeout time.Duration
	InitialBackoff time.Duration
	MaxBackoff     time.Duration
}

// RoomSettings holds the timings of a room. Zero fields fall back to
// DefaultRoomSettings, so callers only set what they want to change.
type RoomSettings struct {
	RoundDuration   time.Duration
	InterRoundPause time.Duration
	// HintTimes are offsets from the start of a round. They also bound the
	// scoring tiers: a guess before the first hint earns the most points.
	HintTimes []time.Duration
	// ReconnectGrace is how long a dropped player's seat is held, and how long a
	// game waits for enough players before it is finished early.
	ReconnectGrace time.Duration
	PingInterval   time.Duration
	PingTimeout    time.Duration
	WriteTimeout   time.Duration
	// StartTimeout bounds saving a new game.
	StartTimeout time.Duration
	// FinishedRoomLinger keeps a finished room open so players can read the result.
	FinishedRoomLinger time.Duration
	// EmptyRoomGrace is how long a lobby without people stays open.
	EmptyRoomGrace time.Duration
	SaveRetry      RetryPolicy
}

func DefaultRoomSettings() RoomSettings {
	return RoomSettings{
		RoundDuration:      60 * time.Second,
		InterRoundPause:    2 * time.Second,
		HintTimes:          []time.Duration{10 * time.Second, 30 * time.Second, 50 * time.Second},
		ReconnectGrace:     20 * time.Second,
		PingInterval:       20 * time.Second,
		PingTimeout:        10 * time.Second,
		WriteTimeout:       10 * time.Second,
		StartTimeout:       7 * time.Second, // below the deadline of the start request
		FinishedRoomLinger: 60 * time.Second,
		EmptyRoomGrace:     60 * time.Second,
		SaveRetry: RetryPolicy{
			MaxAttempts:    4,
			AttemptTimeout: 3 * time.Second,
			InitialBackoff: time.Second,
			MaxBackoff:     8 * time.Second,
		},
	}
}

func (s RoomSettings) withDefaults() RoomSettings {
	defaults := DefaultRoomSettings()
	for _, field := range []struct {
		value    *time.Duration
		fallback time.Duration
	}{
		{&s.RoundDuration, defaults.RoundDuration},
		{&s.InterRoundPause, defaults.InterRoundPause},
		{&s.ReconnectGrace, defaults.ReconnectGrace},
		{&s.PingInterval, defaults.PingInterval},
		{&s.PingTimeout, defaults.PingTimeout},
		{&s.WriteTimeout, defaults.WriteTimeout},
		{&s.StartTimeout, defaults.StartTimeout},
		{&s.FinishedRoomLinger, defaults.FinishedRoomLinger},
		{&s.EmptyRoomGrace, defaults.EmptyRoomGrace},
	} {
		if *field.value <= 0 {
			*field.value = field.fallback
		}
	}
	if s.HintTimes == nil {
		s.HintTimes = defaults.HintTimes
	}
	s.SaveRetry = s.SaveRetry.normalized()
	return s
}

// roundSeconds is the whole-second duration stored with a round, rounded up
// because the database only accepts positive values.
func (s RoomSettings) roundSeconds() int {
	return int((s.RoundDuration + time.Second - 1) / time.Second)
}

// pointsAfter returns the points for a correct guess made after elapsed time.
func (s RoomSettings) pointsAfter(elapsed time.Duration) int {
	for i, points := range []int{5, 3, 2} {
		if i < len(s.HintTimes) && elapsed < s.HintTimes[i] {
			return points
		}
	}
	return 1
}

func (p RetryPolicy) normalized() RetryPolicy {
	defaults := DefaultRoomSettings().SaveRetry
	if p.MaxAttempts <= 0 {
		p.MaxAttempts = defaults.MaxAttempts
	}
	if p.AttemptTimeout <= 0 {
		p.AttemptTimeout = defaults.AttemptTimeout
	}
	if p.InitialBackoff <= 0 {
		p.InitialBackoff = defaults.InitialBackoff
	}
	if p.MaxBackoff <= 0 {
		p.MaxBackoff = defaults.MaxBackoff
	}
	if p.MaxBackoff < p.InitialBackoff {
		p.MaxBackoff = p.InitialBackoff
	}
	return p
}

func (p RetryPolicy) backoffAfter(failedAttempt int) time.Duration {
	delay := p.InitialBackoff
	for i := 1; i < failedAttempt && delay < p.MaxBackoff; i++ {
		delay *= 2
		if delay > p.MaxBackoff {
			return p.MaxBackoff
		}
	}
	return delay
}
