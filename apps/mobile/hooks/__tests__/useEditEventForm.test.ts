/**
 * Tests for useEditEventForm — issue #2029.
 *
 * The store seeds from an existing event (loadEvent), tracks field-level
 * changes, allows step navigation, and can be reset.  Saving lifecycle
 * (saveStatus) is also covered.
 */
import { act, renderHook } from '@testing-library/react-native';
import { useEditEventForm } from '../useEditEventForm';

const BASE_EVENT = {
  eventId: 'evt-abc-123',
  title: 'Stellar Meridian 2026',
  description: 'Annual conference.',
  category: 'Technology',
  eventDate: '2026-11-12',
  eventTime: '09:00',
  locationType: 'physical' as const,
  venueName: 'London Science Center',
  venueAddress: 'London, UK',
  virtualLink: '',
  coverImageUri: null,
  coverImageUrl: 'https://cdn.agora.events/cover.jpg',
};

beforeEach(() => {
  act(() => {
    useEditEventForm.getState().resetEdit();
  });
});

describe('useEditEventForm', () => {
  it('initialises with blank defaults and no changed fields', () => {
    const { result } = renderHook(() => useEditEventForm());
    expect(result.current.eventId).toBeNull();
    expect(result.current.changedFields.size).toBe(0);
    expect(result.current.saveStatus).toBe('idle');
  });

  it('loadEvent seeds the store and clears changedFields', () => {
    const { result } = renderHook(() => useEditEventForm());
    act(() => {
      result.current.loadEvent(BASE_EVENT);
    });
    expect(result.current.title).toBe(BASE_EVENT.title);
    expect(result.current.eventDate).toBe(BASE_EVENT.eventDate);
    expect(result.current.locationType).toBe('physical');
    expect(result.current.changedFields.size).toBe(0);
    expect(result.current.currentStep).toBe(1);
  });

  it('setStep1 marks only changed fields', () => {
    const { result } = renderHook(() => useEditEventForm());
    act(() => { result.current.loadEvent(BASE_EVENT); });

    act(() => {
      result.current.setStep1({
        title: 'New Title',
        description: BASE_EVENT.description,
        category: BASE_EVENT.category,
        eventDate: BASE_EVENT.eventDate,
        eventTime: BASE_EVENT.eventTime,
      });
    });

    expect(result.current.title).toBe('New Title');
    expect(result.current.changedFields.has('title')).toBe(true);
    expect(result.current.changedFields.has('description')).toBe(false);
  });

  it('setStep2 marks changed location fields', () => {
    const { result } = renderHook(() => useEditEventForm());
    act(() => { result.current.loadEvent(BASE_EVENT); });

    act(() => {
      result.current.setStep2({
        locationType: 'virtual',
        venueName: '',
        venueAddress: '',
        virtualLink: 'https://meet.example.com',
      });
    });

    expect(result.current.locationType).toBe('virtual');
    expect(result.current.changedFields.has('locationType')).toBe(true);
    expect(result.current.changedFields.has('virtualLink')).toBe(true);
    expect(result.current.changedFields.has('category')).toBe(false);
  });

  it('changing nothing produces an empty changedFields set', () => {
    const { result } = renderHook(() => useEditEventForm());
    act(() => { result.current.loadEvent(BASE_EVENT); });

    act(() => {
      result.current.setStep1({
        title: BASE_EVENT.title,
        description: BASE_EVENT.description,
        category: BASE_EVENT.category,
        eventDate: BASE_EVENT.eventDate,
        eventTime: BASE_EVENT.eventTime,
      });
    });

    expect(result.current.changedFields.size).toBe(0);
  });

  it('goToStep navigates wizard steps without touching form data', () => {
    const { result } = renderHook(() => useEditEventForm());
    act(() => { result.current.loadEvent(BASE_EVENT); });

    act(() => { result.current.goToStep(2); });
    expect(result.current.currentStep).toBe(2);
    expect(result.current.title).toBe(BASE_EVENT.title);
  });

  it('setSaveStatus transitions between states and captures error message', () => {
    const { result } = renderHook(() => useEditEventForm());
    act(() => { result.current.loadEvent(BASE_EVENT); });

    act(() => { result.current.setSaveStatus('saving'); });
    expect(result.current.saveStatus).toBe('saving');
    expect(result.current.saveError).toBeNull();

    act(() => { result.current.setSaveStatus('error', 'Network timeout'); });
    expect(result.current.saveStatus).toBe('error');
    expect(result.current.saveError).toBe('Network timeout');

    act(() => { result.current.setSaveStatus('done'); });
    expect(result.current.saveStatus).toBe('done');
    expect(result.current.saveError).toBeNull();
  });

  it('resetEdit clears all state back to blank', () => {
    const { result } = renderHook(() => useEditEventForm());
    act(() => {
      result.current.loadEvent(BASE_EVENT);
      result.current.setStep1({
        ...BASE_EVENT,
        title: 'Changed Title',
      });
      result.current.setSaveStatus('error', 'some error');
    });

    act(() => { result.current.resetEdit(); });

    expect(result.current.eventId).toBeNull();
    expect(result.current.title).toBe('');
    expect(result.current.changedFields.size).toBe(0);
    expect(result.current.saveStatus).toBe('idle');
    expect(result.current.saveError).toBeNull();
  });

  it('setCoverImageUri and setCoverImageUrl update independently', () => {
    const { result } = renderHook(() => useEditEventForm());
    act(() => { result.current.loadEvent(BASE_EVENT); });

    act(() => { result.current.setCoverImageUri('file:///tmp/new.jpg'); });
    expect(result.current.coverImageUri).toBe('file:///tmp/new.jpg');
    expect(result.current.coverImageUrl).toBe(BASE_EVENT.coverImageUrl);

    act(() => { result.current.setCoverImageUrl('https://cdn.agora.events/new.jpg'); });
    expect(result.current.coverImageUrl).toBe('https://cdn.agora.events/new.jpg');
    expect(result.current.changedFields.has('coverImageUrl')).toBe(true);
  });
});
