import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMachine } from "@xstate/react";
import {
  findConflicts,
  remainingDigits,
  type Difficulty,
  type ServerMsg,
  type ShadowProgress,
} from "@sudoku/engine";
import { WS_URL } from "../config.js";
import { setActiveMatch } from "./activeMatch.js";
import { arenaMachine } from "./arenaMachine.js";
import {
  applyAck,
  applyMove,
  freshBoard,
  fromSnapshot,
  isMove,
  type BoardState,
  type Move,
} from "./boardState.js";
import { getIdentity } from "./identity.js";
import { WsClient, type ConnectionState } from "./wsClient.js";

export type ArenaIntent =
  | { kind: "queue"; difficulty: Difficulty }
  | { kind: "room"; code: string }
  | { kind: "resume"; matchId: string };

export function useArena(intent: ArenaIntent) {
  const identity = useMemo(getIdentity, []);
  const [snapshot, send] = useMachine(arenaMachine);
  const [conn, setConn] = useState<ConnectionState>("connecting");
  const [bs, setBs] = useState<BoardState>(freshBoard);
  const [sel, setSel] = useState<number | null>(null);
  const [notesMode, setNotesMode] = useState(false);
  const [opponents, setOpponents] = useState<Map<string, ShadowProgress>>(new Map());
  const [serverOffset, setServerOffset] = useState(0);

  const clientRef = useRef<WsClient | null>(null);
  /** the match we are in; while set, reconnecting resumes it instead of queueing */
  const matchRef = useRef<string | null>(intent.kind === "resume" ? intent.matchId : null);
  /** moves made while offline, to be replayed over the next snapshot */
  const unsentRef = useRef<Move[]>([]);

  const enterMatch = useCallback((matchId: string | null) => {
    matchRef.current = matchId;
    setActiveMatch(matchId);
  }, []);

  const handleMessage = useCallback(
    (msg: ServerMsg) => {
      switch (msg.t) {
        case "matchFound":
          enterMatch(msg.matchId);
          send({
            type: "MATCH_FOUND",
            matchId: msg.matchId,
            youId: msg.youId,
            players: msg.players,
            difficulty: msg.difficulty,
          });
          break;
        case "countdown":
          send({ type: "COUNTDOWN", secondsLeft: msg.secondsLeft });
          break;
        case "matchStart":
          setBs(freshBoard(msg.givens));
          send({ type: "MATCH_START", startTs: msg.startTs, players: msg.players });
          break;
        case "moveAck":
          setBs((prev) => applyAck(prev, msg.cell, msg.ok));
          break;
        case "opponentProgress":
          setOpponents((prev) => new Map(prev).set(msg.progress.playerId, msg.progress));
          break;
        case "stateSnapshot": {
          const unsent = unsentRef.current;
          unsentRef.current = [];
          enterMatch(msg.matchId);
          setBs(fromSnapshot(msg, unsent));
          setOpponents(new Map(msg.opponents.map((o) => [o.playerId, o])));
          setServerOffset(msg.serverNow - Date.now());
          send({
            type: "RESUME",
            matchId: msg.matchId,
            youId: msg.youId,
            players: msg.players,
            difficulty: msg.difficulty,
            startTs: msg.startTs,
          });
          break;
        }
        case "matchOver":
          enterMatch(null);
          send({ type: "MATCH_OVER", results: msg.results });
          break;
        case "error":
          if (msg.code === "match_gone") enterMatch(null);
          send({ type: "SERVER_ERROR", code: msg.code, message: msg.message });
          break;
        case "pong":
          break;
      }
    },
    [send, enterMatch],
  );

  // open the socket once; on every (re)connect either resume the match or join one
  useEffect(() => {
    const client = new WsClient({
      url: () => {
        const params = new URLSearchParams({ key: identity.key, handle: identity.handle });
        if (matchRef.current !== null) params.set("match", matchRef.current);
        return `${WS_URL}/ws?${params.toString()}`;
      },
      onMessage: handleMessage,
      onStateChange: (state) => {
        setConn(state);
        if (state !== "open") return;
        if (matchRef.current !== null) unsentRef.current = client.unsent().filter(isMove);
        else if (intent.kind === "queue") client.send({ t: "joinQueue", difficulty: intent.difficulty });
        else if (intent.kind === "room") client.send({ t: "joinRoom", code: intent.code });
        send({ type: "CONNECTED" });
      },
    });
    clientRef.current = client;
    client.connect();
    return () => client.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const play = useCallback(
    (move: Move) => {
      if (snapshot.value !== "playing" || bs.given[move.cell]) return;
      setBs((prev) => applyMove(prev, move));
      clientRef.current?.send(move);
    },
    [snapshot.value, bs.given],
  );

  const place = useCallback(
    (digit: number) => {
      if (sel == null) return;
      if (notesMode && bs.board[sel] === 0) play({ t: "noteMove", cell: sel, value: digit });
      // tapping the same number clears it
      else if (bs.board[sel] === digit) play({ t: "eraseMove", cell: sel });
      else play({ t: "placeMove", cell: sel, value: digit });
    },
    [sel, notesMode, bs.board, play],
  );

  const erase = useCallback(() => {
    if (sel == null) return;
    if (bs.board[sel] === 0 && (bs.notes[sel]?.length ?? 0) === 0) return;
    play({ t: "eraseMove", cell: sel });
  }, [sel, bs.board, bs.notes, play]);

  /** Give up the match (or the wait for one). If we're offline, the server's grace window does it. */
  const leave = useCallback(() => {
    if (matchRef.current !== null) clientRef.current?.send({ t: "leaveMatch" });
    enterMatch(null);
  }, [enterMatch]);

  // combine local duplicate-conflicts (for feel) with server-confirmed wrongs
  const conflicts = useMemo(() => {
    const c = findConflicts(bs.board);
    for (const w of bs.wrong) c.add(w);
    return c;
  }, [bs.board, bs.wrong]);

  const remaining = useMemo(() => remainingDigits(bs.board), [bs.board]);
  const filled = useMemo(() => bs.board.filter((v) => v !== 0).length, [bs.board]);

  return {
    phase: snapshot.value,
    context: snapshot.context,
    conn,
    board: bs.board,
    given: bs.given,
    notes: bs.notes,
    mistakes: bs.mistakes,
    filled,
    sel,
    notesMode,
    conflicts,
    remaining,
    opponents: useMemo(() => [...opponents.values()], [opponents]),
    serverOffset,
    select: setSel,
    place,
    erase,
    toggleNotes: useCallback(() => setNotesMode((m) => !m), []),
    leave,
  };
}
