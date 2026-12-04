# Quai Cloud

- Nothing is read of what passes through but the home id and the path.
- What every home shares (`HomeLinks`, `ApnsLive`, `PublicAccessLive`, `ServerInfo`) is built once in `main.ts`; the
  rest is per home, found by its token's home id or its pairing code (`Homes`), never another home's.
