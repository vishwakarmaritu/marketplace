package config

import "testing"

func TestHasInsecureDBSSL(t *testing.T) {
	cases := []struct {
		dsn  string
		want bool
	}{
		{"", true},
		{"postgres://user:pass@localhost:5432/marketplace", true},
		{"postgres://user:pass@localhost:5432/marketplace?sslmode=disable", true},
		{"postgresql://user:pass@db.example.com:5432/app?sslmode=require", false},
		{"postgres://user:pass@db.example.com:5432/app?sslmode=verify-full", false},
		{"host=db.example.com port=5432 dbname=app sslmode=disable", true},
		{"host=db.example.com port=5432 dbname=app sslmode=require", false},
		{"host=db.example.com port=5432 dbname=app SSLMODE=VERIFY-CA", false},
	}

	for _, tc := range cases {
		if got := HasInsecureDBSSL(tc.dsn); got != tc.want {
			t.Errorf("HasInsecureDBSSL(%q) = %v, want %v", tc.dsn, got, tc.want)
		}
	}
}
