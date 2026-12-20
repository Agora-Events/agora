import React from 'react';
import { Animated } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import Step4Review from '../step-4-review';
import { useEventCreationForm } from '@/hooks/useEventCreationForm';
import {
  COVER_IMAGE_MAX_BYTES,
  isValidUploadedImageUrl,
  uploadCoverImage,
  validateCoverImage,
} from '@/services/coverImageUpload';

const mockPickerLaunch = jest.fn();
const mockPickerPerm = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({ back: jest.fn(), replace: jest.fn() }),
}));

jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ token: 'test-token' }),
}));

jest.mock('expo-image-picker', () => ({
  MediaTypeOptions: { Images: 'Images' },
  requestMediaLibraryPermissionsAsync: (...args: unknown[]) => mockPickerPerm(...args),
  launchImageLibraryAsync: (...args: unknown[]) => mockPickerLaunch(...args),
}));

jest.mock('@/services/coverImageUpload', () => {
  const actual = jest.requireActual('@/services/coverImageUpload');
  return {
    ...actual,
    uploadCoverImage: jest.fn(),
  };
});

const mockUploadCoverImage = uploadCoverImage as jest.MockedFunction<typeof uploadCoverImage>;

beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = jest.fn();
  jest.spyOn(Animated, 'timing').mockReturnValue({
    start: jest.fn(),
    stop: jest.fn(),
    reset: jest.fn(),
  } as unknown as Animated.CompositeAnimation);

  useEventCreationForm.getState().resetForm();
  useEventCreationForm.getState().setStep1({
    title: 'Stellar Meridian 2026',
    description: 'Annual developer summit',
    category: 'Technology',
    eventDate: '2026-10-15',
    eventTime: '09:00',
  });
  useEventCreationForm.getState().setStep2({
    locationType: 'physical',
    venueName: 'London Hall',
    venueAddress: '1 Main Rd',
    virtualLink: '',
  });
  useEventCreationForm.getState().setTiers([
    {
      id: 'tier-1',
      name: 'GA',
      priceUsdc: '25',
      quantity: '100',
      saleStart: '2026-09-01',
      saleEnd: '2026-10-14',
    },
  ]);
  mockPickerPerm.mockResolvedValue({ status: 'granted' });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('coverImageUpload validation (#2030)', () => {
  it('validates image dimensions, file size, and MIME type with helpful messages', () => {
    expect(
      validateCoverImage({
        uri: 'file:///cover.jpg',
        width: 1600,
        height: 900,
        fileSize: 1024 * 1024,
        mimeType: 'image/jpeg',
      })
    ).toEqual({ valid: true, mimeType: 'image/jpeg' });

    const tooSmall = validateCoverImage({
      uri: 'file:///tiny.png',
      width: 320,
      height: 200,
      fileSize: 100_000,
      mimeType: 'image/png',
    });
    expect(tooSmall.valid).toBe(false);
    if (!tooSmall.valid) {
      expect(tooSmall.message).toContain('640 × 360');
    }

    const tooLarge = validateCoverImage({
      uri: 'file:///huge.jpg',
      width: 2400,
      height: 1350,
      fileSize: COVER_IMAGE_MAX_BYTES + 1024 * 1024,
      mimeType: 'image/jpeg',
    });
    expect(tooLarge.valid).toBe(false);
    if (!tooLarge.valid) {
      expect(tooLarge.message).toContain('5 MB');
    }

    const badMime = validateCoverImage({
      uri: 'file:///anim.gif',
      width: 1200,
      height: 800,
      fileSize: 200_000,
      mimeType: 'image/gif',
    });
    expect(badMime.valid).toBe(false);

    expect(isValidUploadedImageUrl('https://cdn.agora.events/covers/1.jpg')).toBe(true);
    expect(isValidUploadedImageUrl('file:///local/cover.jpg')).toBe(false);
    expect(isValidUploadedImageUrl('')).toBe(false);
  });
});

describe('Step4Review cover image upload and preview (#2030)', () => {
  it('supports selecting, previewing, replacing, and removing a cover image', async () => {
    mockPickerLaunch
      .mockResolvedValueOnce({
        canceled: false,
        assets: [
          {
            uri: 'file:///first-cover.jpg',
            width: 1600,
            height: 900,
            fileSize: 800_000,
            mimeType: 'image/jpeg',
          },
        ],
      })
      .mockResolvedValueOnce({
        canceled: false,
        assets: [
          {
            uri: 'file:///second-cover.png',
            width: 1920,
            height: 1080,
            fileSize: 900_000,
            mimeType: 'image/png',
          },
        ],
      });

    mockUploadCoverImage
      .mockResolvedValueOnce('https://cdn.agora.events/covers/first.jpg')
      .mockResolvedValueOnce('https://cdn.agora.events/covers/second.png');

    const { getByTestId, findByTestId, queryByTestId } = render(<Step4Review />);

    // Select first image
    fireEvent.press(getByTestId('cover-image-picker'));
    expect(await findByTestId('cover-image-preview')).toBeTruthy();
    expect(await findByTestId('cover-image-uploaded-badge')).toBeTruthy();
    expect(useEventCreationForm.getState().coverImageUrl).toBe(
      'https://cdn.agora.events/covers/first.jpg'
    );

    // Replace image
    fireEvent.press(getByTestId('cover-image-replace-button'));
    await waitFor(() => {
      expect(useEventCreationForm.getState().coverImageUrl).toBe(
        'https://cdn.agora.events/covers/second.png'
      );
    });

    // Remove image
    fireEvent.press(getByTestId('cover-image-remove-button'));
    expect(queryByTestId('cover-image-preview')).toBeNull();
    expect(useEventCreationForm.getState().coverImageUri).toBeNull();
    expect(useEventCreationForm.getState().coverImageUrl).toBeNull();
  });

  it('rejects undersized images with a helpful validation message', async () => {
    mockPickerLaunch.mockResolvedValueOnce({
      canceled: false,
      assets: [
        {
          uri: 'file:///small.jpg',
          width: 300,
          height: 200,
          fileSize: 120_000,
          mimeType: 'image/jpeg',
        },
      ],
    });

    const { getByTestId, findByTestId, queryByTestId } = render(<Step4Review />);
    fireEvent.press(getByTestId('cover-image-picker'));

    const err = await findByTestId('cover-image-validation-error');
    expect(err).toHaveTextContent(/640 × 360/);
    expect(queryByTestId('cover-image-preview')).toBeNull();
    expect(mockUploadCoverImage).not.toHaveBeenCalled();
  });

  it('shows retryable upload failure and refuses to publish a broken image URL', async () => {
    mockPickerLaunch.mockResolvedValueOnce({
      canceled: false,
      assets: [
        {
          uri: 'file:///cover.jpg',
          width: 1600,
          height: 900,
          fileSize: 700_000,
          mimeType: 'image/jpeg',
        },
      ],
    });

    mockUploadCoverImage
      .mockRejectedValueOnce(new Error('Network error while uploading cover image.'))
      .mockResolvedValueOnce('https://cdn.agora.events/covers/retried.jpg');

    const { getByTestId, findByTestId, getByText } = render(<Step4Review />);
    fireEvent.press(getByTestId('cover-image-picker'));

    expect(await findByTestId('cover-image-upload-error')).toBeTruthy();

    // Attempting to publish while upload is failed must NOT create the event
    fireEvent.press(getByText('🚀 Publish Event'));
    await waitFor(() => {
      expect(global.fetch).not.toHaveBeenCalled();
    });

    // Retry upload succeeds
    fireEvent.press(getByTestId('cover-image-retry-button'));
    expect(await findByTestId('cover-image-uploaded-badge')).toBeTruthy();
    expect(useEventCreationForm.getState().coverImageUrl).toBe(
      'https://cdn.agora.events/covers/retried.jpg'
    );
  });
});
