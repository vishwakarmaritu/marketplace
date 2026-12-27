package middleware

import (
	"sync"
	"time"

	"github.com/gofiber/fiber/v2"
)

type slidingWindowLimiter struct {
	mu          sync.Mutex
	max         int
	window      time.Duration
	buckets     map[string][]time.Time
	lastCleanup time.Time
}

func newSlidingWindowLimiter(max int, window time.Duration) *slidingWindowLimiter {
	return &slidingWindowLimiter{
		max:     max,
		window:  window,
		buckets: make(map[string][]time.Time),
	}
}

func (l *slidingWindowLimiter) allowAt(key string, now time.Time) bool {
	cutoff := now.Add(-l.window)

	l.mu.Lock()
	defer l.mu.Unlock()

	if l.lastCleanup.IsZero() {
		l.lastCleanup = now
	} else if now.Sub(l.lastCleanup) >= l.window {
		for k, existing := range l.buckets {
			kept := existing[:0]
			for _, ts := range existing {
				if ts.After(cutoff) {
					kept = append(kept, ts)
				}
			}
			if len(kept) == 0 {
				delete(l.buckets, k)
			} else {
				l.buckets[k] = kept
			}
		}
		l.lastCleanup = now
	}

	existing := l.buckets[key]
	kept := existing[:0]
	for _, ts := range existing {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	if len(kept) >= l.max {
		l.buckets[key] = kept
		return false
	}
	l.buckets[key] = append(kept, now)
	return true
}

// RateLimit applies a per-IP in-memory sliding-window limit to a route.
func RateLimit(max int, window time.Duration, message string) fiber.Handler {
	limiter := newSlidingWindowLimiter(max, window)
	return func(c *fiber.Ctx) error {
		key := c.IP()
		if !limiter.allowAt(key, time.Now()) {
			return c.Status(fiber.StatusTooManyRequests).JSON(fiber.Map{
				"error": message,
			})
		}
		return c.Next()
	}
}
