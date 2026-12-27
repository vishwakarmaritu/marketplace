package middleware

import (
	"testing"
	"time"
)

func TestSlidingWindowLimiter(t *testing.T) {
	base := time.Date(2026, 12, 27, 10, 0, 0, 0, time.UTC)
	l := newSlidingWindowLimiter(3, time.Minute)

	for i := 0; i < 3; i++ {
		if !l.allowAt("1.2.3.4", base) {
			t.Fatalf("expected request %d to be allowed", i+1)
		}
	}
	if l.allowAt("1.2.3.4", base) {
		t.Fatal("expected request over max to be blocked")
	}
	if !l.allowAt("5.6.7.8", base) {
		t.Fatal("expected separate IP to be allowed")
	}

	later := base.Add(time.Minute + time.Second)
	if !l.allowAt("9.9.9.9", later) {
		t.Fatal("expected new window request to be allowed")
	}
	if _, exists := l.buckets["1.2.3.4"]; exists {
		t.Fatal("expected expired bucket to be pruned")
	}
}
