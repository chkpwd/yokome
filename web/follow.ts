import type { Player } from "../src/shared/protocol.ts";

/** The player to show: the one picked, or else the only one playing, if that may be taken unasked. */
export function toFollow(players: Player[], chosenId: string | null, auto: boolean): Player | null {
  return players.find((player) => player.id === chosenId) ?? (auto && players.length === 1 ? players[0]! : null);
}
