package realtime

import (
	"testing"
	"time"
)

func TestPanicWhileHoldingLockClosesOnlyThatRoom(t *testing.T) {
	deleted := make(chan string, 1)
	room, err := NewRoom("panicking", &endGameLifecycleStub{}, func(code string) { deleted <- code })
	if err != nil {
		t.Fatal(err)
	}

	room.goSafe("test", func() {
		room.mu.Lock()
		panic("boom")
	})

	for name, wait := range map[string]func() bool{
		"closed":  func() bool { <-room.done; return true },
		"deleted": func() bool { return <-deleted == "panicking" },
	} {
		result := make(chan bool, 1)
		go func() { result <- wait() }()
		select {
		case ok := <-result:
			if !ok {
				t.Fatalf("room was not %s", name)
			}
		case <-time.After(time.Second):
			t.Fatalf("room was not %s while the lock was held", name)
		}
	}
}

func TestPanicInRunLoopClosesRoom(t *testing.T) {
	room, err := NewRoomUnitTest("run-panic")
	if err != nil {
		t.Fatal(err)
	}
	go room.Run()
	room.directMessage <- DirectMessage{} // a message without a recipient panics

	select {
	case <-room.done:
	case <-time.After(time.Second):
		t.Fatal("room did not close after its loop panicked")
	}
}
