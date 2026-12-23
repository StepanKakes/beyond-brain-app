import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Markdown } from '@tiptap/markdown';
import { TableKit } from '@tiptap/extension-table';
import { TaskItem } from '@tiptap/extension-task-item';
import { TaskList } from '@tiptap/extension-task-list';
import { Placeholder } from '@tiptap/extensions';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import StarterKit from '@tiptap/starter-kit';
import { askLink } from '../components/beyond/ui/ask';

/**
 * Skript karty: stránka, do které se rovnou píše. Uvnitř se drží markdown
 * (čte ho brain i mobil), ale člověk ho nevidí. Ukládá se samo chvíli po
 * posledním úhozu a při zavření karty. Dokud do textu nikdo nesáhne, uložený
 * markdown se nemění, ani kdyby ho editor zapsal o chlup jinak.
 */

const AUTOSAVE_MS = 700;

/**
 * Tiptap zapisuje opatrně: "=>" jako "=&gt;", "[JMÉNO]" s lomítky a prázdný
 * řádek jako "&nbsp;". Text čte i brain a Notion, tak se vrací do běžné
 * podoby všude tam, kde to nezmění význam.
 */
const clean = (markdown: string) =>
  markdown
    .replace(/^&nbsp;$/gm, '\u00a0')
    .replace(/(?<=\S[ \t]*)&gt;/g, '>')
    .replace(/&lt;(?![a-z/!?])/gi, '<')
    .replace(/&amp;(?!#?\w+;)/g, '&')
    .replace(/\\\[(?![ x]\\\])([^\]\\\n]+)\\\](?![([:])/g, '[$1]')
    .replace(/(?<=[\p{L}\p{N}])\\_(?=[\p{L}\p{N}])/gu, '_')
    .trimEnd();

export default function ScriptEditor({
  text,
  placeholder,
  onSave,
}: {
  text: string;
  placeholder: string;
  onSave: (text: string) => void;
}) {
  const [dirty, setDirty] = useState(false);
  /** Poslední známý uložený text: náš vlastní nebo ten ze serveru. */
  const saved = useRef(text);
  const draft = useRef(text);
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  const timer = useRef<number | undefined>(undefined);

  const flush = useRef(() => {
    window.clearTimeout(timer.current);
    if (draft.current !== saved.current) {
      saved.current = draft.current;
      saveRef.current(draft.current);
    }
    setDirty(false);
  });

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        underline: false,
        link: {
          openOnClick: true,
          // Jinak by se odkazem stal i název souboru jako poznamky.md.
          shouldAutoLink: (url) => /^(https?:\/\/|www\.)/i.test(url),
          HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer' },
        },
      }),
      Markdown.configure({ markedOptions: { gfm: true, breaks: true } }),
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit,
      Placeholder.configure({ placeholder }),
    ],
    content: text,
    contentType: 'markdown',
    editorProps: {
      attributes: { class: 'pl-ed-page', 'aria-label': 'Skript a poznámky', spellcheck: 'true', lang: 'cs' },
      handleKeyDown: (view, event) => {
        if (event.key !== 'Escape') return false;
        // První Esc jen vyskočí z psaní, kartu zavře až druhý.
        event.stopPropagation();
        view.dom.blur();
        return true;
      },
    },
    onUpdate: ({ editor: ed }) => {
      draft.current = clean(ed.getMarkdown());
      setDirty(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => flush.current(), AUTOSAVE_MS);
    },
    onBlur: () => flush.current(),
  });

  // Text mezitím změnil někdo jiný (brain, Štěpán). Rozepsané se nepřepisuje.
  useEffect(() => {
    if (!editor || text === saved.current) return;
    if (draft.current !== saved.current || editor.isFocused) return;
    saved.current = text;
    draft.current = text;
    editor.commands.setContent(text, { contentType: 'markdown', emitUpdate: false });
  }, [text, editor]);

  useEffect(() => {
    const save = flush.current;
    const warn = (event: BeforeUnloadEvent) => {
      if (draft.current === saved.current) return;
      save();
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      save();
    };
  }, []);

  if (!editor) return null;
  return (
    <div className="pl-ed">
      <div className="pl-ed-bar">
        <Tools editor={editor} />
        <span className="pl-ed-state" aria-live="polite">{dirty ? 'Ukládám' : 'Uloženo'}</span>
      </div>
      <BubbleMenu editor={editor} options={{ placement: 'top' }} className="pl-ed-bubble">
        <Tools editor={editor} />
      </BubbleMenu>
      <EditorContent editor={editor} />
    </div>
  );
}

function Tools({ editor }: { editor: Editor }) {
  const on = useEditorState({
    editor,
    selector: ({ editor: ed }) => ({
      bold: ed.isActive('bold'),
      italic: ed.isActive('italic'),
      heading: ed.isActive('heading'),
      bullet: ed.isActive('bulletList'),
      task: ed.isActive('taskList'),
      quote: ed.isActive('blockquote'),
      link: ed.isActive('link'),
    }),
  });

  const setLink = async () => {
    const previous = editor.getAttributes('link').href as string | undefined;
    const url = await askLink(previous);
    if (url === null) return;
    const href = url.trim();
    if (!href || href === 'https://') editor.chain().focus().extendMarkRange('link').unsetLink().run();
    else editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
  };

  return (
    <div className="pl-ed-tools" role="toolbar" aria-label="Formátování">
      <Tool label="Nadpis" on={on.heading} run={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>Nadpis</Tool>
      <Tool label="Tučně" on={on.bold} run={() => editor.chain().focus().toggleBold().run()}><b>B</b></Tool>
      <Tool label="Kurzíva" on={on.italic} run={() => editor.chain().focus().toggleItalic().run()}><i>I</i></Tool>
      <Tool label="Odrážky" on={on.bullet} run={() => editor.chain().focus().toggleBulletList().run()}>Odrážky</Tool>
      <Tool label="Zaškrtávací seznam" on={on.task} run={() => editor.chain().focus().toggleTaskList().run()}>Úkoly</Tool>
      <Tool label="Citace" on={on.quote} run={() => editor.chain().focus().toggleBlockquote().run()}>Citace</Tool>
      <Tool label="Odkaz" on={on.link} run={() => void setLink()}>Odkaz</Tool>
    </div>
  );
}

function Tool({ label, on, run, children }: { label: string; on: boolean; run: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      className={`pl-ed-tool${on ? ' is-on' : ''}`}
      title={label}
      aria-label={label}
      aria-pressed={on}
      // Klik na tlačítko nesmí zrušit označený text.
      onMouseDown={(event) => event.preventDefault()}
      onClick={run}
    >
      {children}
    </button>
  );
}
