// Where the music is: the room chip above the art, and the "Play in" sheet it opens (A9: rooms,
// never devices). The sheet is the core's own, like every sheet.

import { useState } from "preact/hooks";
import type { MediaNode, MediaRoom } from "../../contracts/view.ts";
import { Icon } from "../icons/index.ts";
import { Tap } from "./controls.tsx";
import { STATE_WORD } from "./media-parts.tsx";
import { Layer } from "./overlays.tsx";

/** Three bars that say "this is the room that is playing". */
export function Eq() {
  return (
    <span class="jv-eq" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

function RoomText(props: { room: MediaRoom }) {
  const { name, state, title } = props.room;
  return (
    <span class="jv-item-text">
      <b>{name}</b>
      <small class="jv-sub">
        {title === undefined ? STATE_WORD[state] : `${STATE_WORD[state]} · ${title}`}
      </small>
    </span>
  );
}

/** The rooms, the one playing here marked as current (`here`: its id). */
export function Rooms(props: { rooms: MediaRoom[]; here?: string }) {
  return (
    <ul class="jv-list jv-rooms">
      {props.rooms.map((room) => (
        <li
          class={`jv-item jv-room-${room.state}`}
          key={room.id}
          aria-current={room.id === props.here ? "true" : undefined}
        >
          {room.action === undefined ? (
            <RoomText room={room} />
          ) : (
            <Tap action={room.action} class="jv-item-main jv-item-tap">
              <RoomText room={room} />
            </Tap>
          )}
          {room.volume === undefined ? null : <span class="jv-trailing">{room.volume}</span>}
        </li>
      ))}
    </ul>
  );
}

/** The room chip above the art; with rooms to offer, it opens "Play in" as a sheet. */
export function RoomChip(props: { node: MediaNode }) {
  const n = props.node;
  const [open, setOpen] = useState(false);
  const rooms = n.rooms ?? [];
  const word = `${STATE_WORD[n.state]} in ${n.room.name}`;
  const body = (
    <>
      {n.state === "playing" ? <Eq /> : null}
      <span>{n.room.name}</span>
      {rooms.length === 0 ? null : <Icon name="down" />}
    </>
  );
  if (rooms.length === 0) {
    return (
      <span class="jv-chip jv-room-chip" role="img" aria-label={word}>
        {body}
      </span>
    );
  }
  return (
    <>
      <button
        type="button"
        class="jv-hit jv-chip jv-room-chip"
        aria-label={`${word}. Change room`}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {body}
      </button>
      {open ? (
        <Layer present="sheet" label="Play in" onClose={() => setOpen(false)}>
          <h2 class="jv-sheet-title">Play in</h2>
          <Rooms rooms={rooms} here={n.room.id} />
        </Layer>
      ) : null}
    </>
  );
}
