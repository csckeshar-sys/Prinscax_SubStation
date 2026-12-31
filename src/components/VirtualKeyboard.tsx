import { useEffect, useRef, useState } from 'react';
import { Keyboard, X } from 'lucide-react';

type EditableField = HTMLInputElement | HTMLTextAreaElement;

const textInputTypes = new Set(['text', 'search', 'tel', 'url', 'email', 'password', 'number']);
const letterRows = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const symbolRows = ['!@#$%^&*()', '-_=+[]{}\\|', ';:\'"`,<.>/?'];
const shiftedCharacters: Record<string, string> = {
  '1': '!', '2': '@', '3': '#', '4': '$', '5': '%',
  '6': '^', '7': '&', '8': '*', '9': '(', '0': ')',
  '-': '_', '=': '+', ',': '<', '.': '>', '/': '?',
};

function isEditableField(target: EventTarget | null): target is EditableField {
  if (target instanceof HTMLTextAreaElement) return !target.disabled && !target.readOnly;
  if (!(target instanceof HTMLInputElement)) return false;
  return textInputTypes.has(target.type.toLowerCase()) && !target.disabled && !target.readOnly;
}

function isGlobalKeyboardDisabled(field: EditableField | null): boolean {
  return Boolean(field?.closest('[data-global-virtual-keyboard="off"]'));
}

function setFieldValue(field: EditableField, value: string, cursor: number) {
  if (field instanceof HTMLTextAreaElement) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    setter?.call(field, value);
  } else {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(field, value);
  }
  try {
    field.setSelectionRange(cursor, cursor);
  } catch {
    // Number inputs do not support selection ranges.
  }
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

export default function VirtualKeyboard() {
  const [activeField, setActiveField] = useState<EditableField | null>(null);
  const [open, setOpen] = useState(false);
  const [shifted, setShifted] = useState(false);
  const [symbols, setSymbols] = useState(false);
  const [dockPosition, setDockPosition] = useState({ left: 10, top: 10, scale: 1 });
  const keyboardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleFocusIn = (event: FocusEvent) => {
      if (!isEditableField(event.target)) return;
      if (isGlobalKeyboardDisabled(event.target)) {
        setActiveField(null);
        setOpen(false);
        return;
      }
      setActiveField(event.target);
      setOpen(true);
      setShifted(false);
      setSymbols(false);
    };

    const handleFocusOut = (event: FocusEvent) => {
      if (event.relatedTarget instanceof Node && keyboardRef.current?.contains(event.relatedTarget)) return;
      window.setTimeout(() => {
        const focused = document.activeElement;
        if (keyboardRef.current?.contains(focused)) return;
        if (!isEditableField(focused) || isGlobalKeyboardDisabled(focused)) {
          setActiveField(null);
          setOpen(false);
          setShifted(false);
          setSymbols(false);
        } else {
          setActiveField(focused);
          setOpen(true);
        }
      }, 0);
    };

    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);
    return () => {
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
    };
  }, []);

  const focusedField = activeField?.isConnected ? activeField : null;
  const numeric = focusedField instanceof HTMLInputElement
    && (focusedField.type === 'number' || focusedField.type === 'tel' || focusedField.inputMode === 'numeric' || focusedField.inputMode === 'decimal');
  const decimal = focusedField instanceof HTMLInputElement
    && (focusedField.type === 'number' || focusedField.inputMode === 'decimal');

  useEffect(() => {
    if (!open || !focusedField) return;
    const updatePosition = () => {
      if (!focusedField.isConnected) return;
      const width = Math.min(numeric ? 320 : 680, window.innerWidth - 20);
      const fieldBounds = focusedField.getBoundingClientRect();
      const gap = window.innerHeight <= 380 ? 4 : 8;
      const availableHeight = Math.max(0, window.innerHeight - fieldBounds.bottom - gap - 8);
      const naturalHeight = keyboardRef.current?.offsetHeight ?? (numeric ? 190 : 240);
      const scale = Math.min(1, availableHeight / naturalHeight);
      const scaledWidth = width * scale;
      const left = Math.max(10, Math.min(
        fieldBounds.left + (fieldBounds.width - scaledWidth) / 2,
        window.innerWidth - scaledWidth - 10,
      ));
      const top = Math.max(10, fieldBounds.bottom + gap);
      setDockPosition((current) => current.left === left && current.top === top && current.scale === scale
        ? current
        : { left, top, scale });
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [focusedField, numeric, open]);

  const insertText = (text: string) => {
    const field = activeField;
    if (!field?.isConnected) return;
    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? start;
    const value = field.value.slice(0, start) + text + field.value.slice(end);
    if (field instanceof HTMLInputElement && field.maxLength > 0 && value.length > field.maxLength) return;
    setFieldValue(field, value, start + text.length);
    field.focus();
    if (shifted) setShifted(false);
  };

  const backspace = () => {
    const field = activeField;
    if (!field?.isConnected) return;
    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? start;
    if (start === 0 && end === 0) return;
    const removeFrom = start === end ? start - 1 : start;
    const value = field.value.slice(0, removeFrom) + field.value.slice(end);
    setFieldValue(field, value, removeFrom);
    field.focus();
  };

  const finish = () => {
    activeField?.blur();
    setActiveField(null);
    setOpen(false);
    setShifted(false);
    setSymbols(false);
  };

  const keyButton = (label: string, action: () => void, className = '') => (
    <button
      type="button"
      className={`virtual-key ${className}`.trim()}
      key={label}
      aria-label={label}
      onPointerDown={(event) => event.preventDefault()}
      onClick={action}
    >
      {label}
    </button>
  );

  return (
    <div className="virtual-keyboard-dock" style={{ left: `${dockPosition.left}px`, top: `${dockPosition.top}px`, transform: `scale(${dockPosition.scale})`, transformOrigin: 'top left' }}>
      {!open && focusedField && <button
        type="button"
        className="virtual-keyboard-toggle"
        aria-label="Open on-screen keyboard"
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => setOpen(true)}
      >
        <Keyboard size={17} />
      </button>}
      {open && <div
        ref={keyboardRef}
        className={`virtual-keyboard${numeric ? ' virtual-keyboard-numeric' : ''}`}
        role="group"
        aria-label="On-screen keyboard"
        onPointerDown={(event) => {
          if (event.target instanceof HTMLButtonElement) event.preventDefault();
        }}
      >
        <div className="virtual-keyboard-heading">
          <span><Keyboard size={16} /> On-screen keyboard</span>
          <button type="button" className="virtual-keyboard-close" aria-label="Hide keyboard" onClick={() => setOpen(false)}><X size={18} /></button>
        </div>
        {!focusedField ? <p className="virtual-keyboard-hint">Tap a text field to start typing.</p>
          : numeric ? <div className="virtual-keyboard-number-grid">
          {'123456789'.split('').map((key) => keyButton(key, () => insertText(key)))}
          {keyButton('⌫', backspace, 'virtual-key-wide')}
          {decimal && keyButton('.', () => insertText('.'))}
          {keyButton('0', () => insertText('0'))}
          {keyButton('Done', finish, 'virtual-key-done')}
        </div> : <>
          <div className="virtual-keyboard-rows">
            {(symbols ? symbolRows : ['1234567890', ...letterRows]).map((row) => <div className="virtual-keyboard-row" key={row}>
              {row.split('').map((key) => {
                const display = symbols
                  ? key
                  : shifted ? shiftedCharacters[key] || key.toUpperCase() : key;
                return keyButton(display, () => insertText(display));
              })}
            </div>)}
            <div className="virtual-keyboard-row virtual-keyboard-actions">
              {keyButton(shifted ? '⇧' : 'Shift', () => setShifted((value) => !value), 'virtual-key-wide')}
              {keyButton(symbols ? 'ABC' : '?123', () => { setSymbols((value) => !value); setShifted(false); }, 'virtual-key-wide')}
              {!symbols && ['-', '_', '@', '.', ',', '/', '?'].map((key) => keyButton(key, () => insertText(key)))}
              {keyButton('⌫', backspace, 'virtual-key-wide')}
            </div>
          </div>
          <div className="virtual-keyboard-row virtual-keyboard-bottom-row">
            {keyButton('Space', () => insertText(' '), 'virtual-key-space')}
            {keyButton('Clear', () => {
              const field = activeField;
              if (!field) return;
              setFieldValue(field, '', 0);
              field.focus();
            }, 'virtual-key-wide')}
            {keyButton('Done', finish, 'virtual-key-done')}
          </div>
        </>}
      </div>}
    </div>
  );
}
