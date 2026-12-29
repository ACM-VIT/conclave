# 0071. Native assistant answers follow their questions

- Status: Accepted
- Date: 2026-12-29

## Context

The SFU sets the time on a question sent to Conclave. The phone used its own clock for the answer's placeholder. Chat sorts by time, and streaming updates keep the placeholder's time to keep the row in place. If the phone clock was behind the SFU, the answer appeared above its question and stayed there after completion.

## Decision

Place the asker's answer one millisecond after the time on the acknowledged question. This places both rows on the SFU clock and gives them a strict order when the timeline sorts them. Streaming updates and retries keep that position.

## Code

- `MeetingViewModel.swift` passes the acknowledged question time into answer creation.
- `CHT7AssistantRowTests.swift` sends a question with a server time ahead of the phone clock and checks the displayed row order.
