"use client";

import { FormEvent, useState } from 'react';
import { Protect, PricingTable, UserButton, useAuth } from '@clerk/nextjs';
import DatePicker from 'react-datepicker';
import { fetchEventSource } from '@microsoft/fetch-event-source';

const SECTION_CONFIG = {
  summary: {
    title: "Summary of visit",
    heading: "### Summary of visit for the doctor's records",
    apiValue: 'summary',
  },
  nextSteps: {
    title: 'Next steps for the doctor',
    heading: '### Next steps for the doctor',
    apiValue: 'next_steps',
  },
  email: {
    title: 'Draft email to patient',
    heading: '### Draft of email to patient in patient-friendly language',
    apiValue: 'email',
  },
} as const;

type SectionKey = keyof typeof SECTION_CONFIG;

const SECTION_ORDER: SectionKey[] = ['summary', 'nextSteps', 'email'];

type SectionState = {
  content: string;
  instruction: string;
  loading: boolean;
};

const createInitialSections = (): Record<SectionKey, SectionState> =>
  SECTION_ORDER.reduce((acc, key) => {
    acc[key] = { content: '', instruction: '', loading: false };
    return acc;
  }, {} as Record<SectionKey, SectionState>);

const createEmptySectionContent = (): Record<SectionKey, string> =>
  SECTION_ORDER.reduce((acc, key) => {
    acc[key] = '';
    return acc;
  }, {} as Record<SectionKey, string>);

const resolveSectionKey = (heading: string): SectionKey | null => {
  const normalized = heading.toLowerCase();

  if (normalized.includes('summary')) {
    return 'summary';
  }

  if (normalized.includes('next steps')) {
    return 'nextSteps';
  }

  if (normalized.includes('email')) {
    return 'email';
  }

  return null;
};

const parseSections = (markdown: string): Record<SectionKey, string> => {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const matches = Array.from(normalized.matchAll(/^###\s?.+$/gim));
  const result = createEmptySectionContent();

  if (!matches.length) {
    return result;
  }

  matches.forEach((match, index) => {
    const heading = match[0];
    const key = resolveSectionKey(heading);

    if (!key || result[key]) {
      return;
    }

    const contentStart = (match.index ?? 0) + heading.length;
    const contentEnd = matches[index + 1]?.index ?? normalized.length;
    result[key] = normalized.slice(contentStart, contentEnd).trim();
  });

  return result;
};

const extractSectionContent = (markdown: string, key: SectionKey) => parseSections(markdown)[key];

type SectionEditorProps = {
  title: string;
  sectionKey: SectionKey;
  content: string;
  instruction: string;
  loading: boolean;
  disabled: boolean;
  onContentChange: (value: string) => void;
  onInstructionChange: (value: string) => void;
  onRegenerate: () => void;
};

function SectionEditor({
  title,
  sectionKey,
  content,
  instruction,
  loading,
  disabled,
  onContentChange,
  onInstructionChange,
  onRegenerate,
}: SectionEditorProps) {
  return (
    <div className="bg-white dark:bg-gray-900 rounded-xl shadow-lg p-6 space-y-4 border border-gray-200 dark:border-gray-700">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div>
          <h2 className="text-2xl font-semibold text-gray-900 dark:text-gray-100">{title}</h2>
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Edit manually or provide notes, then ask the assistant to regenerate just this section.
          </p>
        </div>
        <button
          type="button"
          disabled={disabled || loading}
          onClick={onRegenerate}
          className="inline-flex items-center justify-center rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-700 disabled:bg-blue-400"
        >
          {loading ? 'Regenerating…' : 'Regenerate section'}
        </button>
      </div>

      <div className="space-y-2">
        <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
          Assistant notes (optional)
        </label>
        <textarea
          value={instruction}
          onChange={(e) => onInstructionChange(e.target.value)}
          rows={3}
          placeholder="Add clarifications, tone, or constraints for this section."
          className="w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-4 py-2 text-sm text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:border-transparent"
        />
      </div>

      <div className="space-y-2">
        <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
          Editable content
        </label>
        <textarea
          value={content}
          onChange={(e) => onContentChange(e.target.value)}
          rows={8}
          className="w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-4 py-3 text-sm text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          placeholder="Generated content will appear here. You can edit directly."
        />
      </div>

    </div>
  );
}

function ConsultationForm() {
  const { getToken } = useAuth();

  const [patientName, setPatientName] = useState('');
  const [visitDate, setVisitDate] = useState<Date | null>(new Date());
  const [notes, setNotes] = useState('');
  const [sections, setSections] = useState<Record<SectionKey, SectionState>>(() => createInitialSections());
  const [hasResults, setHasResults] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const updateSection = (key: SectionKey, updates: Partial<SectionState>) => {
    setSections((prev) => ({
      ...prev,
      [key]: { ...prev[key], ...updates },
    }));
  };

  const markAllSectionLoading = (isLoading: boolean) => {
    setSections((prev) => {
      const next = { ...prev };
      SECTION_ORDER.forEach((key) => {
        next[key] = { ...prev[key], loading: isLoading };
      });
      return next;
    });
  };

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setHasResults(false);
    setLoading(true);

    setSections((prev) => {
      const next = { ...prev };
      SECTION_ORDER.forEach((key) => {
        next[key] = { ...prev[key], content: '', loading: true };
      });
      return next;
    });

    const jwt = await getToken();
    if (!jwt) {
      setError('Authentication required.');
      markAllSectionLoading(false);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    let buffer = '';

    try {
      await fetchEventSource('/api/consultation', {
        signal: controller.signal,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${jwt}`,
        },
        body: JSON.stringify({
          patient_name: patientName,
          date_of_visit: visitDate?.toISOString().slice(0, 10),
          notes,
        }),
        onmessage(ev) {
          const chunk = ev.data.trim() === '' ? '\n' : ev.data;
          buffer += chunk;
        },
        onclose() {
          const parsed = parseSections(buffer);
          setSections((prev) => {
            const next = { ...prev };
            SECTION_ORDER.forEach((key) => {
              next[key] = { ...prev[key], content: parsed[key], loading: false };
            });
            return next;
          });
          setHasResults(true);
        },
        onerror(err) {
          console.error('SSE error:', err);
          controller.abort();
          markAllSectionLoading(false);
          setError('Unable to generate summary. Please try again.');
        },
      });
    } catch (err) {
      console.error('Generation failed:', err);
      setError('Unable to generate summary. Please try again.');
      markAllSectionLoading(false);
    } finally {
      setLoading(false);
    }
  }

  async function regenerateSection(key: SectionKey) {
    setError(null);

    const jwt = await getToken();
    if (!jwt) {
      setError('Authentication required.');
      return;
    }

    if (!patientName || !visitDate || !notes) {
      setError('Please complete the consultation details before regenerating.');
      return;
    }

    const controller = new AbortController();
    let buffer = '';
    const instruction = sections[key].instruction;
    const currentContent = sections[key].content;

    updateSection(key, { loading: true });

    try {
      await fetchEventSource('/api/consultation', {
        signal: controller.signal,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${jwt}`,
        },
        body: JSON.stringify({
          patient_name: patientName,
          date_of_visit: visitDate?.toISOString().slice(0, 10),
          notes,
          section: SECTION_CONFIG[key].apiValue,
          instruction,
          current_section: currentContent,
        }),
        onmessage(ev) {
          const chunk = ev.data.trim() === '' ? '\n' : ev.data;
          buffer += chunk;
          updateSection(key, { content: extractSectionContent(buffer, key) });
        },
        onclose() {
          updateSection(key, {
            content: extractSectionContent(buffer, key),
            loading: false,
          });
        },
        onerror(err) {
          console.error('Section SSE error:', err);
          controller.abort();
          updateSection(key, { loading: false });
          setError('Unable to regenerate this section. Please try again.');
        },
      });
    } catch (err) {
      console.error('Section regenerate failed:', err);
      updateSection(key, { loading: false });
      setError('Unable to regenerate this section. Please try again.');
    }
  }

  return (
    <div className="container mx-auto px-4 py-12 max-w-5xl space-y-10">
      <div>
        <h1 className="text-4xl font-bold text-gray-900 dark:text-gray-100 mb-2">
          Consultation Notes
        </h1>
        <p className="text-gray-600 dark:text-gray-400">
          Generate AI-assisted documentation and fine-tune each section with targeted regenerations.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6 bg-white dark:bg-gray-900 rounded-xl shadow-lg p-8 border border-gray-200 dark:border-gray-700">
        <div className="space-y-2">
          <label htmlFor="patient" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            Patient Name
          </label>
          <input
            id="patient"
            type="text"
            required
            value={patientName}
            onChange={(e) => setPatientName(e.target.value)}
            className="w-full px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent dark:bg-gray-800 dark:text-white"
            placeholder="Enter patient's full name"
          />
        </div>

        <div className="space-y-2">
          <label htmlFor="date" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            Date of Visit
          </label>
          <DatePicker
            id="date"
            selected={visitDate}
            onChange={(d: Date | null) => setVisitDate(d)}
            dateFormat="yyyy-MM-dd"
            placeholderText="Select date"
            required
            className="w-full px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent dark:bg-gray-800 dark:text-white"
          />
        </div>

        <div className="space-y-2">
          <label htmlFor="notes" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            Consultation Notes
          </label>
          <textarea
            id="notes"
            required
            rows={8}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent dark:bg-gray-800 dark:text-white"
            placeholder="Enter detailed consultation notes..."
          />
        </div>

        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
          <button
            type="submit"
            disabled={loading}
            className="w-full md:w-auto bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-semibold py-3 px-6 rounded-lg transition-colors duration-200"
          >
            {loading ? 'Generating summary…' : 'Generate Summary'}
          </button>
        </div>
      </form>

      {(hasResults || loading) && (
        <section className="space-y-6">
          {SECTION_ORDER.map((key) => (
            <SectionEditor
              key={key}
              title={SECTION_CONFIG[key].title}
              sectionKey={key}
              content={sections[key].content}
              instruction={sections[key].instruction}
              loading={sections[key].loading}
              disabled={!hasResults && !loading}
              onContentChange={(value) => updateSection(key, { content: value })}
              onInstructionChange={(value) => updateSection(key, { instruction: value })}
              onRegenerate={() => regenerateSection(key)}
            />
          ))}
        </section>
      )}
    </div>
  );
}

export default function Product() {
  return (
    <main className="min-h-screen bg-gradient-to-br from-gray-50 to-gray-100 dark:from-gray-900 dark:to-gray-800">
      <div className="absolute top-4 right-4">
        <UserButton showName />
      </div>

      <Protect
        plan="premium_subscription"
        fallback={
          <div className="container mx-auto px-4 py-12">
            <header className="text-center mb-12">
              <h1 className="text-5xl font-bold bg-gradient-to-r from-blue-600 to-indigo-600 bg-clip-text text-transparent mb-4">
                Healthcare Professional Plan
              </h1>
              <p className="text-gray-600 dark:text-gray-400 text-lg mb-8">
                Streamline your patient consultations with AI-powered summaries
              </p>
            </header>
            <div className="max-w-4xl mx-auto">
              <PricingTable />
            </div>
          </div>
        }
      >
        <ConsultationForm />
      </Protect>
    </main>
  );
}