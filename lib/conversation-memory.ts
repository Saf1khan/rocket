import { normalizeText, type TranscriptTurn } from './question-gate';

type Spoken = Pick<TranscriptTurn, 'speaker' | 'text'>;
type Suggestion = { question: string; answer: string };
export type ConversationContext = {
  earlier: Spoken[];
  recent: Spoken[];
  suggestion?: Suggestion;
};

const ignored = new Set('the and for with you your our that this what when where which how why would could did have was were about does can tell more from explain using used'.split(' '));

function terms(text: string) {
  return new Set((normalizeText(text).match(/[\p{L}\p{N}+#]+/gu) ?? [])
    .filter(word => word.length >= 3 && !ignored.has(word)));
}

function clip(text: string, size: number) {
  return text.length <= size ? text : text.slice(0, size / 2) + ' … ' + text.slice(-size / 2);
}

// Never persisted. An answer request holds its own snapshot even when queued.
export class ConversationMemory {
  private turns: Spoken[] = [];
  private candidateRevision = 0;
  private suggestion?: Suggestion;

  record(turn: Spoken) {
    if (!turn.text.trim()) return;
    if (turn.speaker === 'ME') {
      this.candidateRevision++;
      this.suggestion = undefined;
    }
    this.turns.push({ speaker: turn.speaker, text: clip(turn.text.trim(), 2000) });
    if (this.turns.length > 600) this.turns.shift();
  }

  capture(question: string) {
    const revision = this.candidateRevision;
    const turns = this.turns.slice();
    const last = turns.at(-1);
    if (last?.speaker === 'INTERVIEWER' && normalizeText(last.text) === normalizeText(question)) {
      turns.pop();
    }
    const recent = turns.slice(-8);
    const older = turns.slice(0, -8);
    // Match both sides of each older exchange so a project name in a question
    // can retrieve a candidate reply that only refers to it as "it".
    const keywords = terms(question);
    if (keywords.size <= 1) {
      // A new interviewer topic supersedes the preceding candidate reply.
      const anchor = recent.at(-1)?.speaker === 'ME' && recent.at(-2)?.speaker === 'INTERVIEWER'
        ? recent.slice(-2) : recent.slice(-1);
      for (const turn of anchor) {
        for (const word of terms(turn.text)) keywords.add(word);
      }
    }
    const matches = older.flatMap((turn, index) => {
      if (turn.speaker !== 'ME') return [];
      const previous = older[index - 1];
      const pair = previous?.speaker === 'INTERVIEWER' ? [previous, turn] : [turn];
      const words = terms(pair.map(t => t.text).join(' '));
      const score = [...keywords].filter(word => words.has(word)).length;
      return score ? [{ pair, index, score }] : [];
    });
    const earlier = matches.sort((a, b) => b.score - a.score || b.index - a.index)
      .slice(0, 2).sort((a, b) => a.index - b.index).flatMap(match => match.pair);
    return {
      context: (): ConversationContext => ({
        earlier, recent,
        suggestion: revision === this.candidateRevision ? this.suggestion : undefined,
      }),
      answered: (answer: string) => {
        // A slow response must never overwrite something the candidate already said.
        if (revision === this.candidateRevision && question) {
          this.suggestion = { question, answer: clip(answer, 900) };
        }
      },
    };
  }

  reset() {
    this.turns = [];
    this.candidateRevision++;
    this.suggestion = undefined;
  }
}

export function formatConversation(context?: ConversationContext) {
  if (!context) return '';
  const sections: string[] = [];
  function add(label: string, turns: Spoken[], count: number, limit: number) {
    if (!Array.isArray(turns)) return;
    const rows = turns.slice(-count).flatMap(turn => {
      if (typeof turn?.text !== 'string') return [];
      const role = turn.speaker === 'ME' ? 'CANDIDATE' :
        turn.speaker === 'INTERVIEWER' ? 'INTERVIEWER' : 'UNKNOWN';
      return ['[' + role + '] ' + JSON.stringify(clip(turn.text, limit))];
    });
    if (rows.length) sections.push([label, ...rows].join('\n'));
  }
  add('EARLIER RELATED EXCERPTS', context.earlier, 4, 400);
  const suggestion = context.suggestion;
  if (typeof suggestion?.question === 'string' && typeof suggestion.answer === 'string') {
    sections.push('AI SUGGESTION ONLY (unconfirmed, never evidence of speech)\n' +
      JSON.stringify({ question: clip(suggestion.question, 350), answer: clip(suggestion.answer, 900) }));
  }
  add('RECENT SPEECH (oldest first)', context.recent, 8, 650);
  return sections.join('\n\n');
}
