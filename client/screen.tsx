import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { useState } from "react";
import { Image, Text, View } from "react-native";
import { Choices, Confirm, Frame, useReply, useSnapshot } from "./card.tsx";
import { parseWidth } from "./view.ts";

/** "Show full size": the card's snapshot filling the whole screen. */
export function Screen({ client, params, theme }: PluginScreenProps & { client: PluginClientContext }) {
  const { agentId, rowId, kind, mime } = params;
  const { text, failed } = useSnapshot(client, agentId, rowId, true);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { note, done, asked, reply, ask, dismiss, setNote } = useReply(client, agentId, rowId);
  // `""` or a missing param (a screen opened from an old link) means no choices.
  const choices = (params.choices ?? "").split("|").filter(Boolean);
  const line = [{ color: theme.colors.foregroundMuted }, styles.line];

  let body;
  if (failed) body = <Text style={line}>The file could not be loaded.</Text>;
  else if (text === null || size.width === 0 || size.height === 0) body = <Text style={line}>Loading…</Text>;
  else if (kind === "image") body = <Image source={{ uri: `data:${mime};base64,${text}` }} style={size} resizeMode="contain" />;
  else
    body = (
      <Frame
        html={text}
        // `""` or a missing param means none; the frame checks the pattern again.
        anchor={params.anchor || null}
        width={parseWidth(params.width)}
        available={size.width}
        availableHeight={size.height}
        onAsk={ask}
        onNote={setNote}
      />
    );

  // The choices and the note sit below the measured area, so the frame shrinks to make room for them.
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <View style={{ flex: 1 }} onLayout={({ nativeEvent: { layout } }) => setSize({ width: layout.width, height: layout.height })}>
        {body}
      </View>
      <Choices choices={choices} disabled={done} theme={theme} onChoose={reply} />
      {note === null ? null : <Text style={line}>{note}</Text>}
      <Confirm text={asked} theme={theme} onSend={reply} onClose={dismiss} />
    </View>
  );
}

const styles = { line: { paddingHorizontal: 12, paddingVertical: 8 } } as const;
