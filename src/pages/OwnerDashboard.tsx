import React, { useEffect, useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  Plus,
  Upload,
  Trash2,
  Edit3,
  LogOut,
  ShieldAlert,
  CheckCircle2,
  Image as ImageIcon,
  Star,
  ExternalLink,
  X,
  Loader2,
  Link2,
  Info,
} from 'lucide-react';
import { useFirebase } from '../context/FirebaseContext';
import {
  subscribeToCars,
  seedInitialCarsIfNeeded,
  createCar,
  updateCar,
  updateCarImages,
  updateCarStatus,
  deleteCarDocument,
  uploadImageToBackend,
  deleteImageFromBackend,
  getCloudinaryStatus,
} from '../services/carsService';
import type { Car, CarFormInput, CarStatus, FuelType, TransmissionType } from '../types';

const EMPTY_FORM: CarFormInput = {
  title: '',
  make: '',
  model: '',
  year: new Date().getFullYear().toString(),
  price: '£',
  mileage: '',
  transmission: 'Automatic',
  fuel: 'Petrol',
  engine: '',
  description: '',
  images: [],
  status: 'available',
  displayOrder: 1,
};

export default function OwnerDashboard() {
  const {
    user,
    authReady,
    isAdmin,
    signingIn,
    authError,
    signInWithGoogle,
    signInWithGoogleRedirect,
    signOutOwner,
    getIdToken,
  } = useFirebase();

  const [cars, setCars] = useState<Car[]>([]);
  const [loadingCars, setLoadingCars] = useState(true);
  const [cloudinaryConfigured, setCloudinaryConfigured] = useState<boolean | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Per-car image upload & URL input state
  const [uploadingCarId, setUploadingCarId] = useState<string | null>(null);
  const [deletingImageKey, setDeletingImageKey] = useState<string | null>(null);
  const [urlInputs, setUrlInputs] = useState<Record<string, string>>({});
  const [confirmDeleteCarId, setConfirmDeleteCarId] = useState<string | null>(null);

  // Add / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCar, setEditingCar] = useState<Car | null>(null);
  const [formState, setFormState] = useState<CarFormInput>(EMPTY_FORM);
  const [modalImageUrl, setModalImageUrl] = useState('');
  const [modalUploading, setModalUploading] = useState(false);
  const [savingForm, setSavingForm] = useState(false);

  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const modalFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeToCars(
      (list) => {
        setCars(list);
        setLoadingCars(false);
      },
      (err) => {
        setStatusMessage({ type: 'error', text: err.message });
        setLoadingCars(false);
      }
    );
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!authReady || !user || !isAdmin) return;

    let active = true;
    (async () => {
      try {
        const seededNow = await seedInitialCarsIfNeeded(user.uid);
        if (seededNow && active) {
          setStatusMessage({
            type: 'success',
            text: 'Imported your starter vehicle inventory into Firestore.',
          });
        }
        const token = await getIdToken();
        const status = await getCloudinaryStatus(token);
        if (active) {
          setCloudinaryConfigured(status.configured);
        }
      } catch (err) {
        if (active) {
          setStatusMessage({
            type: 'error',
            text: err instanceof Error ? err.message : 'Failed to initialize owner workspace.',
          });
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [authReady, user, isAdmin, getIdToken]);

  const showNotice = (type: 'success' | 'error', text: string) => {
    setStatusMessage({ type, text });
  };

  const handleUploadPhotosForCar = async (car: Car, files: FileList | null) => {
    if (!files || files.length === 0 || !user) return;
    setUploadingCarId(car.id);
    setStatusMessage(null);

    try {
      const token = await getIdToken();
      const uploadedUrls: string[] = [];

      for (const file of Array.from(files)) {
        const url = await uploadImageToBackend(file, token);
        uploadedUrls.push(url);
      }

      const nextImages = [...car.images, ...uploadedUrls].slice(0, 20);
      await updateCarImages(car.id, nextImages, user.uid);
      showNotice(
        'success',
        `Added ${uploadedUrls.length} photo${uploadedUrls.length > 1 ? 's' : ''} to ${car.title}.`
      );
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Photo upload failed.');
    } finally {
      setUploadingCarId(null);
      const input = fileInputRefs.current[car.id];
      if (input) input.value = '';
    }
  };

  const handleAddUrlForCar = async (car: Car) => {
    if (!user) return;
    const rawUrl = (urlInputs[car.id] || '').trim();
    if (!rawUrl) return;

    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('URL must start with https:// or http://');
      }
      const nextImages = [...car.images, rawUrl].slice(0, 20);
      await updateCarImages(car.id, nextImages, user.uid);
      setUrlInputs((prev) => ({ ...prev, [car.id]: '' }));
      showNotice('success', `Added image URL to ${car.title}.`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Please enter a valid image URL.');
    }
  };

  const handleRemoveImageFromCar = async (car: Car, imageUrl: string, index: number) => {
    if (!user) return;
    const key = `${car.id}-${index}`;
    setDeletingImageKey(key);
    setStatusMessage(null);

    try {
      const token = await getIdToken();
      await deleteImageFromBackend(imageUrl, token);
      const nextImages = car.images.filter((_, idx) => idx !== index);
      await updateCarImages(car.id, nextImages, user.uid);
      showNotice('success', `Removed photo from ${car.title}.`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not delete photo.');
    } finally {
      setDeletingImageKey(null);
    }
  };

  const handleSetCoverImage = async (car: Car, index: number) => {
    if (!user || index === 0) return;
    try {
      const reordered = [car.images[index], ...car.images.filter((_, idx) => idx !== index)];
      await updateCarImages(car.id, reordered, user.uid);
      showNotice('success', `Updated cover photo for ${car.title}.`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Could not update cover photo.');
    }
  };

  const handleToggleStatus = async (car: Car) => {
    if (!user) return;
    const nextStatus: CarStatus = car.status === 'available' ? 'sold' : 'available';
    try {
      await updateCarStatus(car.id, nextStatus, user.uid);
      showNotice('success', `${car.title} marked as ${nextStatus}.`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to update status.');
    }
  };

  const handleDeleteCar = async (car: Car) => {
    try {
      const token = await getIdToken();
      for (const imgUrl of car.images) {
        try {
          await deleteImageFromBackend(imgUrl, token);
        } catch {
          // Continue deleting listing even if an external image could not be removed
        }
      }
      await deleteCarDocument(car.id);
      setConfirmDeleteCarId(null);
      showNotice('success', `Deleted ${car.title} from inventory.`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to delete vehicle.');
    }
  };

  const openAddModal = () => {
    setEditingCar(null);
    setFormState({
      ...EMPTY_FORM,
      displayOrder: cars.length + 1,
    });
    setModalImageUrl('');
    setModalOpen(true);
  };

  const openEditModal = (car: Car) => {
    setEditingCar(car);
    setFormState({
      title: car.title,
      make: car.make || '',
      model: car.model || '',
      year: car.year,
      price: car.price,
      mileage: car.mileage,
      transmission: (['Automatic', 'Manual', 'PDK Automatic'].includes(car.transmission)
        ? car.transmission
        : 'Automatic') as TransmissionType,
      fuel: (['Petrol', 'Diesel', 'Electric', 'Hybrid'].includes(car.fuel)
        ? car.fuel
        : 'Petrol') as FuelType,
      engine: car.engine || '',
      description: car.description || '',
      images: [...car.images],
      status: car.status,
      displayOrder: car.displayOrder ?? 1,
    });
    setModalImageUrl('');
    setModalOpen(true);
  };

  const handleModalUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setModalUploading(true);
    try {
      const token = await getIdToken();
      const uploaded: string[] = [];
      for (const file of Array.from(files)) {
        const url = await uploadImageToBackend(file, token);
        uploaded.push(url);
      }
      setFormState((prev) => ({
        ...prev,
        images: [...prev.images, ...uploaded].slice(0, 20),
      }));
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Photo upload failed.');
    } finally {
      setModalUploading(false);
      if (modalFileInputRef.current) modalFileInputRef.current.value = '';
    }
  };

  const handleModalAddImageUrl = () => {
    const trimmed = modalImageUrl.trim();
    if (!trimmed) return;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('URL must start with https:// or http://');
      }
      setFormState((prev) => ({
        ...prev,
        images: [...prev.images, trimmed].slice(0, 20),
      }));
      setModalImageUrl('');
    } catch {
      showNotice('error', 'Please enter a valid image URL starting with https://');
    }
  };

  const handleModalRemoveImage = async (index: number) => {
    const targetUrl = formState.images[index];
    setFormState((prev) => ({
      ...prev,
      images: prev.images.filter((_, idx) => idx !== index),
    }));

    // If removing while adding a brand-new car, clean up Cloudinary immediately
    if (!editingCar && targetUrl) {
      try {
        const token = await getIdToken();
        await deleteImageFromBackend(targetUrl, token);
      } catch {
        // Ignore cleanup failure for unsaved draft
      }
    }
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSavingForm(true);
    setStatusMessage(null);

    try {
      if (editingCar) {
        // Clean up any Cloudinary images removed during edit
        const removed = editingCar.images.filter((url) => !formState.images.includes(url));
        if (removed.length > 0) {
          const token = await getIdToken();
          for (const url of removed) {
            try {
              await deleteImageFromBackend(url, token);
            } catch {
              // Best-effort Cloudinary cleanup
            }
          }
        }
        await updateCar(editingCar.id, formState, user.uid);
        showNotice('success', `Saved changes to ${formState.title}.`);
      } else {
        await createCar(formState, user.uid);
        showNotice('success', `Added ${formState.title} to your website.`);
      }
      setModalOpen(false);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Failed to save vehicle.');
    } finally {
      setSavingForm(false);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-brand-gray flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-brand-black"></div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-brand-gray py-24 px-4 flex items-center justify-center">
        <div className="bg-white rounded-3xl p-10 max-w-md w-full shadow-xl border border-gray-100 text-center">
          <span className="text-brand-red font-bold tracking-widest uppercase text-xs mb-2 block">
            Tolujoe Autos
          </span>
          <h1 className="text-3xl font-heading font-bold text-brand-black mb-3">
            Owner Portal
          </h1>
          <p className="text-gray-500 mb-8 font-light">
            Sign in with your dealership Google account to add vehicles, upload car photos, or remove old images.
          </p>
          {authError && (
            <div className="mb-5 p-4 rounded-xl bg-red-50 border border-red-200 text-left text-sm text-red-700 flex items-start gap-2.5">
              <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5 text-brand-red" />
              <span>{authError}</span>
            </div>
          )}
          <button
            type="button"
            disabled={signingIn}
            onClick={() => void signInWithGoogle()}
            className="w-full bg-brand-black hover:bg-gray-800 disabled:opacity-60 text-white py-4 px-6 rounded-xl font-bold transition-all shadow-lg cursor-pointer flex items-center justify-center gap-3"
          >
            {signingIn ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                Opening Google Sign-In...
              </>
            ) : (
              'Sign in with Google'
            )}
          </button>
          <button
            type="button"
            disabled={signingIn}
            onClick={() => void signInWithGoogleRedirect()}
            className="mt-4 text-xs text-gray-500 hover:text-brand-black underline cursor-pointer disabled:opacity-50"
          >
            Popup blocked? Try redirect sign-in
          </button>
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-brand-gray py-24 px-4 flex items-center justify-center">
        <div className="bg-white rounded-3xl p-10 max-w-md w-full shadow-xl border border-gray-100 text-center">
          <div className="w-16 h-16 bg-red-50 text-brand-red rounded-full flex items-center justify-center mx-auto mb-5">
            <ShieldAlert className="h-8 w-8" />
          </div>
          <h1 className="text-2xl font-heading font-bold text-brand-black mb-2">
            Owner Access Required
          </h1>
          <p className="text-gray-500 mb-6 text-sm">
            Signed in as <span className="font-semibold text-brand-black">{user.email}</span>, which is not authorized to edit Tolujoe Autos inventory.
          </p>
          <button
            type="button"
            onClick={() => signOutOwner()}
            className="w-full bg-brand-black hover:bg-gray-800 text-white py-3.5 px-6 rounded-xl font-bold transition-colors cursor-pointer"
          >
            Sign Out &amp; Switch Account
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-brand-gray py-12">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Top Bar */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-6 mb-10">
          <div>
            <span className="text-brand-red font-bold tracking-widest uppercase text-xs mb-1 block">
              Owner Portal
            </span>
            <h1 className="text-4xl font-heading font-bold text-brand-black tracking-tight">
              Manage Cars &amp; Photos
            </h1>
            <p className="text-gray-500 text-sm mt-1">
              Signed in as {user.email}. Changes publish live to tolujoeautos.com immediately.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={openAddModal}
              className="bg-brand-red hover:bg-red-700 text-white px-6 py-3.5 rounded-xl font-bold transition-all shadow-md flex items-center gap-2 cursor-pointer"
            >
              <Plus className="h-5 w-5" /> Add New Car
            </button>
            <Link
              to="/cars"
              className="bg-white hover:bg-gray-50 text-brand-black border border-gray-200 px-5 py-3.5 rounded-xl font-bold transition-colors flex items-center gap-2"
            >
              <ExternalLink className="h-4 w-4" /> View Live Site
            </Link>
            <button
              type="button"
              onClick={() => signOutOwner()}
              className="bg-white hover:bg-gray-50 text-gray-600 border border-gray-200 px-4 py-3.5 rounded-xl font-semibold transition-colors flex items-center gap-2 cursor-pointer"
            >
              <LogOut className="h-4 w-4" /> Sign Out
            </button>
          </div>
        </div>

        {/* Cloudinary Setup Notice when env vars are not set yet */}
        {cloudinaryConfigured === false && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 mb-8 flex items-start gap-4">
            <Info className="h-6 w-6 text-amber-600 flex-shrink-0 mt-0.5" />
            <div className="text-sm text-amber-900 space-y-1">
              <p className="font-bold text-base">
                Connect your free Cloudinary account to enable direct photo uploads
              </p>
              <p>
                Create a free account at <span className="font-semibold">cloudinary.com</span> (no credit card needed), copy your{' '}
                <code className="bg-amber-100 px-1.5 py-0.5 rounded font-mono text-xs">CLOUDINARY_CLOUD_NAME</code>,{' '}
                <code className="bg-amber-100 px-1.5 py-0.5 rounded font-mono text-xs">CLOUDINARY_API_KEY</code>, and{' '}
                <code className="bg-amber-100 px-1.5 py-0.5 rounded font-mono text-xs">CLOUDINARY_API_SECRET</code>{' '}
                into your server Secrets, then restart the server. You can still delete photos, edit cars, or paste image URLs right now.
              </p>
            </div>
          </div>
        )}

        {/* Feedback Toast */}
        {statusMessage && (
          <div
            className={`mb-8 rounded-2xl p-4 px-5 flex items-center justify-between border ${
              statusMessage.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            <div className="flex items-center gap-3 text-sm font-medium">
              {statusMessage.type === 'success' ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-600 flex-shrink-0" />
              ) : (
                <ShieldAlert className="h-5 w-5 text-brand-red flex-shrink-0" />
              )}
              <span>{statusMessage.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusMessage(null)}
              className="text-current opacity-60 hover:opacity-100 p-1 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Inventory List */}
        {loadingCars ? (
          <div className="flex justify-center py-20">
            <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-brand-black"></div>
          </div>
        ) : cars.length === 0 ? (
          <div className="bg-white rounded-3xl p-16 text-center shadow-sm border border-gray-100">
            <ImageIcon className="h-12 w-12 text-gray-300 mx-auto mb-4" />
            <h2 className="text-2xl font-heading font-bold text-brand-black mb-2">No cars in inventory yet</h2>
            <p className="text-gray-500 mb-6">Click &ldquo;Add New Car&rdquo; to list your first vehicle.</p>
            <button
              type="button"
              onClick={openAddModal}
              className="bg-brand-red hover:bg-red-700 text-white px-6 py-3 rounded-xl font-bold cursor-pointer"
            >
              + Add New Car
            </button>
          </div>
        ) : (
          <div className="space-y-8">
            {cars.map((car) => (
              <div
                key={car.id}
                className="bg-white rounded-3xl p-6 md:p-8 shadow-[0_8px_30px_rgb(0,0,0,0.04)] border border-gray-100"
              >
                {/* Car Header & Actions */}
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-6 border-b border-gray-100">
                  <div>
                    <div className="flex items-center gap-3 flex-wrap">
                      <h2 className="text-2xl font-heading font-bold text-brand-black">
                        {car.title}
                      </h2>
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider ${
                          car.status === 'available'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-red-50 text-brand-red border border-red-200'
                        }`}
                      >
                        {car.status}
                      </span>
                    </div>
                    <p className="text-gray-500 text-sm mt-1">
                      {car.price} &bull; {car.year} &bull; {car.mileage} &bull; {car.transmission} &bull; {car.fuel}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => handleToggleStatus(car)}
                      className="px-4 py-2.5 rounded-xl text-sm font-bold border border-gray-200 hover:border-brand-black text-brand-black transition-colors cursor-pointer"
                    >
                      {car.status === 'available' ? 'Mark as Sold' : 'Mark Available'}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(car)}
                      className="px-4 py-2.5 rounded-xl text-sm font-bold bg-brand-gray hover:bg-gray-200 text-brand-black transition-colors flex items-center gap-1.5 cursor-pointer"
                    >
                      <Edit3 className="h-4 w-4" /> Edit Details
                    </button>
                    {confirmDeleteCarId === car.id ? (
                      <div className="flex items-center gap-2 bg-red-50 px-3 py-1.5 rounded-xl border border-red-200">
                        <span className="text-xs font-bold text-red-900">Delete car?</span>
                        <button
                          type="button"
                          onClick={() => handleDeleteCar(car)}
                          className="text-xs font-bold bg-brand-red text-white px-3 py-1.5 rounded-lg cursor-pointer"
                        >
                          Yes, Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteCarId(null)}
                          className="text-xs font-bold text-gray-600 px-2 py-1.5 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteCarId(car.id)}
                        className="px-4 py-2.5 rounded-xl text-sm font-bold text-red-600 hover:bg-red-50 border border-red-100 transition-colors flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" /> Delete Car
                      </button>
                    )}
                  </div>
                </div>

                {/* Photos Management Section */}
                <div className="pt-6">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-5">
                    <div>
                      <h3 className="font-bold text-brand-black text-sm uppercase tracking-wider">
                        Vehicle Photos ({car.images.length}/20)
                      </h3>
                      <p className="text-xs text-gray-500">
                        The first photo is shown as the main cover image on the website.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <input
                        ref={(el) => {
                          fileInputRefs.current[car.id] = el;
                        }}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/avif"
                        multiple
                        className="hidden"
                        onChange={(e) => handleUploadPhotosForCar(car, e.target.files)}
                      />
                      <button
                        type="button"
                        disabled={uploadingCarId === car.id}
                        onClick={() => fileInputRefs.current[car.id]?.click()}
                        className="bg-brand-black hover:bg-gray-800 disabled:opacity-50 text-white px-5 py-2.5 rounded-xl text-sm font-bold transition-colors flex items-center gap-2 cursor-pointer"
                      >
                        {uploadingCarId === car.id ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" /> Uploading...
                          </>
                        ) : (
                          <>
                            <Upload className="h-4 w-4" /> Upload Photos
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Image Grid */}
                  {car.images.length > 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4 mb-5">
                      {car.images.map((imgUrl, idx) => {
                        const deletingThis = deletingImageKey === `${car.id}-${idx}`;
                        return (
                          <div
                            key={`${car.id}-img-${idx}`}
                            className="group relative aspect-[4/3] rounded-2xl overflow-hidden bg-gray-100 border border-gray-200"
                          >
                            <img
                              src={imgUrl}
                              alt={`${car.title} photo ${idx + 1}`}
                              className="w-full h-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                            {idx === 0 && (
                              <span className="absolute top-2 left-2 bg-brand-black/85 text-white text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full">
                                Cover
                              </span>
                            )}
                            <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/80 via-black/40 to-transparent flex items-center justify-between gap-1">
                              {idx > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => handleSetCoverImage(car, idx)}
                                  className="bg-white/90 hover:bg-white text-brand-black text-[11px] font-bold px-2.5 py-1 rounded-lg flex items-center gap-1 cursor-pointer"
                                  title="Make this the main cover photo"
                                >
                                  <Star className="h-3 w-3" /> Cover
                                </button>
                              ) : (
                                <span />
                              )}
                              <button
                                type="button"
                                disabled={deletingThis}
                                onClick={() => handleRemoveImageFromCar(car, imgUrl, idx)}
                                className="bg-brand-red hover:bg-red-700 disabled:opacity-50 text-white p-1.5 rounded-lg transition-colors cursor-pointer"
                                title="Delete photo"
                              >
                                {deletingThis ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <Trash2 className="h-4 w-4" />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="bg-gray-50 border border-dashed border-gray-300 rounded-2xl p-8 text-center text-gray-500 text-sm mb-5">
                      No photos yet. Upload photos or paste an image link below.
                    </div>
                  )}

                  {/* Quick Paste URL */}
                  <div className="flex flex-col sm:flex-row gap-2 max-w-xl">
                    <div className="relative flex-grow">
                      <Link2 className="h-4 w-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="url"
                        value={urlInputs[car.id] || ''}
                        onChange={(e) =>
                          setUrlInputs((prev) => ({ ...prev, [car.id]: e.target.value }))
                        }
                        placeholder="Or paste an image link (https://...)"
                        className="w-full pl-10 pr-4 py-2.5 text-sm border border-gray-200 rounded-xl bg-gray-50 focus:bg-white focus:border-brand-black outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => handleAddUrlForCar(car)}
                      className="px-4 py-2.5 rounded-xl text-sm font-bold bg-gray-100 hover:bg-gray-200 text-brand-black transition-colors cursor-pointer"
                    >
                      Add Link
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Add / Edit Car Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 md:p-8 shadow-2xl my-8 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-4 mb-6 border-b border-gray-100">
              <h2 className="text-2xl font-heading font-bold text-brand-black">
                {editingCar ? `Edit ${editingCar.title}` : 'Add New Vehicle'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-2 text-gray-400 hover:text-brand-black rounded-full cursor-pointer"
              >
                <X className="h-6 w-6" />
              </button>
            </div>

            <form onSubmit={handleSaveModal} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-600 mb-1.5">
                    Vehicle Title *
                  </label>
                  <input
                    type="text"
                    required
                    value={formState.title}
                    onChange={(e) => setFormState({ ...formState, title: e.target.value })}
                    placeholder="e.g. Mercedes-Benz G-Class G63 AMG"
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-brand-black outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-600 mb-1.5">
                    Make *
                  </label>
                  <input
                    type="text"
                    required
                    value={formState.make}
                    onChange={(e) => setFormState({ ...formState, make: e.target.value })}
                    placeholder="e.g. Mercedes-Benz"
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-brand-black outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-600 mb-1.5">
                    Model *
                  </label>
                  <input
                    type="text"
                    required
                    value={formState.model}
                    onChange={(e) => setFormState({ ...formState, model: e.target.value })}
                    placeholder="e.g. G-Class"
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-brand-black outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-600 mb-1.5">
                    Price *
                  </label>
                  <input
                    type="text"
                    required
                    value={formState.price}
                    onChange={(e) => setFormState({ ...formState, price: e.target.value })}
                    placeholder="e.g. £85,000"
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-brand-black outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-600 mb-1.5">
                    Year *
                  </label>
                  <input
                    type="text"
                    required
                    value={formState.year}
                    onChange={(e) => setFormState({ ...formState, year: e.target.value })}
                    placeholder="e.g. 2023"
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-brand-black outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-600 mb-1.5">
                    Mileage *
                  </label>
                  <input
                    type="text"
                    required
                    value={formState.mileage}
                    onChange={(e) => setFormState({ ...formState, mileage: e.target.value })}
                    placeholder="e.g. 12,000 miles"
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-brand-black outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-600 mb-1.5">
                    Engine
                  </label>
                  <input
                    type="text"
                    value={formState.engine}
                    onChange={(e) => setFormState({ ...formState, engine: e.target.value })}
                    placeholder="e.g. 4.0L V8 Twin-Turbo"
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-brand-black outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-600 mb-1.5">
                    Transmission
                  </label>
                  <select
                    value={formState.transmission}
                    onChange={(e) =>
                      setFormState({ ...formState, transmission: e.target.value as TransmissionType })
                    }
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 bg-white focus:border-brand-black outline-none"
                  >
                    <option value="Automatic">Automatic</option>
                    <option value="Manual">Manual</option>
                    <option value="PDK Automatic">PDK Automatic</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-600 mb-1.5">
                    Fuel Type
                  </label>
                  <select
                    value={formState.fuel}
                    onChange={(e) => setFormState({ ...formState, fuel: e.target.value as FuelType })}
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 bg-white focus:border-brand-black outline-none"
                  >
                    <option value="Petrol">Petrol</option>
                    <option value="Diesel">Diesel</option>
                    <option value="Hybrid">Hybrid</option>
                    <option value="Electric">Electric</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-600 mb-1.5">
                    Status
                  </label>
                  <select
                    value={formState.status}
                    onChange={(e) =>
                      setFormState({ ...formState, status: e.target.value as CarStatus })
                    }
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 bg-white focus:border-brand-black outline-none"
                  >
                    <option value="available">Available</option>
                    <option value="sold">Sold</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-600 mb-1.5">
                    Display Order
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={formState.displayOrder}
                    onChange={(e) =>
                      setFormState({
                        ...formState,
                        displayOrder: Number(e.target.value) || 0,
                      })
                    }
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-brand-black outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-600 mb-1.5">
                    Description
                  </label>
                  <textarea
                    rows={3}
                    value={formState.description}
                    onChange={(e) => setFormState({ ...formState, description: e.target.value })}
                    placeholder="Condition, service history, highlights..."
                    className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-brand-black outline-none"
                  />
                </div>
              </div>

              {/* Modal Photos */}
              <div className="pt-2 border-t border-gray-100">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-xs font-bold uppercase tracking-wider text-gray-600">
                    Photos ({formState.images.length}/20)
                  </span>
                  <input
                    ref={modalFileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/avif"
                    multiple
                    className="hidden"
                    onChange={(e) => handleModalUploadFiles(e.target.files)}
                  />
                  <button
                    type="button"
                    disabled={modalUploading}
                    onClick={() => modalFileInputRef.current?.click()}
                    className="bg-brand-black hover:bg-gray-800 disabled:opacity-50 text-white px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    {modalUploading ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Uploading...
                      </>
                    ) : (
                      <>
                        <Upload className="h-3.5 w-3.5" /> Upload Photos
                      </>
                    )}
                  </button>
                </div>

                {formState.images.length > 0 && (
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-3 mb-3">
                    {formState.images.map((url, idx) => (
                      <div
                        key={`modal-img-${idx}`}
                        className="relative aspect-[4/3] rounded-xl overflow-hidden bg-gray-100 border border-gray-200"
                      >
                        <img
                          src={url}
                          alt={`Upload ${idx + 1}`}
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                        <button
                          type="button"
                          onClick={() => handleModalRemoveImage(idx)}
                          className="absolute top-1.5 right-1.5 bg-brand-red text-white p-1 rounded-lg shadow cursor-pointer"
                          title="Remove photo"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex gap-2">
                  <input
                    type="url"
                    value={modalImageUrl}
                    onChange={(e) => setModalImageUrl(e.target.value)}
                    placeholder="Or paste an image URL (https://...)"
                    className="flex-grow px-3.5 py-2 text-sm border border-gray-200 rounded-xl bg-gray-50 outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleModalAddImageUrl}
                    className="px-4 py-2 rounded-xl text-sm font-bold bg-gray-100 hover:bg-gray-200 text-brand-black cursor-pointer"
                  >
                    Add
                  </button>
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-gray-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-5 py-3 rounded-xl font-bold text-gray-600 hover:bg-gray-100 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingForm || modalUploading}
                  className="bg-brand-red hover:bg-red-700 disabled:opacity-50 text-white px-7 py-3 rounded-xl font-bold transition-colors flex items-center gap-2 cursor-pointer"
                >
                  {savingForm && <Loader2 className="h-4 w-4 animate-spin" />}
                  {editingCar ? 'Save Changes' : 'Publish Vehicle'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
