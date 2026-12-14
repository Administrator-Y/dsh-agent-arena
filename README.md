# dsh-agent-arena

A Chinese chess arena for DeepSeek Harness. Every AI seat is a **real conversation** in
your own workspace, so you can open it, read its reasoning and keep playing.

## Features

- Two seats per match: human vs AI, AI vs AI, or human vs human on one board.
- Each AI seat owns a DSH conversation, named after its match (Black AI · mmxm48lyb1).
- The move tool is armed per turn, so a model cannot move out of turn.
- Legal-move highlighting, forbidden-cell markers, capture tray, move sounds.
- Configurable turn timeout: keep, forfeit, or retry N times (0 minutes = no limit).
- Your choice what happens to seat conversations when a match ends: keep or archive.

## Install

````sh
dsh plugin add dsh-agent-arena
````

Or install from the marketplace entry.

## Settings

Plugin page → 智能体竞技场: sidebar entry style, move sounds, turn timeout, seat
conversation handling, agent preset and prompts.

![对局界面](assets/screenshots/arena-1.png)
![对局记录](assets/screenshots/arena-2.png)

## License

MIT
