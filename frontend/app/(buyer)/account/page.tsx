"use client";

import React, { useEffect, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/context/ToastContext";
import { apiFetch, getErrorMessage } from "@/lib/api";
import type { ShippingAddress, User } from "@/lib/types";
import { ConfirmModal } from "@/components/ConfirmModal";
import { RoleGuard } from "@/components/RoleGuard";
import { RoleBadge } from "@/components/StatusBadge";

function AccountContent() {
  const { user, refreshUser } = useAuth();
  const { pushToast } = useToast();

  const [name, setName] = useState(user?.name || "");
  const [prevUserName, setPrevUserName] = useState(user?.name || "");
  const [profileError, setProfileError] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  if ((user?.name || "") !== prevUserName) {
    setPrevUserName(user?.name || "");
    setName(user?.name || "");
  }

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [savingPassword, setSavingPassword] = useState(false);

  const isBuyer = user?.role === "buyer";
  const [addresses, setAddresses] = useState<ShippingAddress[]>([]);
  const [editingAddrId, setEditingAddrId] = useState<number | null>(null);
  const [addrLabel, setAddrLabel] = useState("Home");
  const [addrFull, setAddrFull] = useState("");
  const [addrDefault, setAddrDefault] = useState(true);
  const [addrError, setAddrError] = useState<string | null>(null);
  const [savingAddr, setSavingAddr] = useState(false);
  const [deleteAddrTarget, setDeleteAddrTarget] = useState<ShippingAddress | null>(null);
  const [deletingAddr, setDeletingAddr] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    if (!isBuyer) return;
    let cancelled = false;
    async function loadAddresses() {
      try {
        const res = await apiFetch<{ addresses: ShippingAddress[] }>("/addresses");
        if (!cancelled) {
          setAddresses(res.addresses || []);
        }
      } catch {
        // Non-fatal
      }
    }
    void loadAddresses();
    return () => {
      cancelled = true;
    };
  }, [isBuyer, refreshTick]);

  async function handleSaveProfile(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setProfileError(null);
    if (!name.trim()) {
      setProfileError("Name cannot be empty.");
      return;
    }
    setSavingProfile(true);
    try {
      await apiFetch<{ user: User }>("/auth/me", {
        method: "PATCH",
        body: { name: name.trim() },
      });
      await refreshUser();
      pushToast("Profile updated", "success");
    } catch (err) {
      setProfileError(getErrorMessage(err, "Failed to update profile"));
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPasswordError(null);
    if (newPassword.length < 8) {
      setPasswordError("New password must be at least 8 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("New passwords do not match.");
      return;
    }
    setSavingPassword(true);
    try {
      await apiFetch("/auth/change-password", {
        method: "POST",
        body: { current_password: currentPassword, new_password: newPassword },
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      pushToast("Password updated. Other active sessions were signed out.", "success");
    } catch (err) {
      setPasswordError(getErrorMessage(err, "Failed to change password"));
    } finally {
      setSavingPassword(false);
    }
  }

  function startEditAddress(addr: ShippingAddress) {
    setEditingAddrId(addr.id);
    setAddrLabel(addr.label);
    setAddrFull(addr.full_address);
    setAddrDefault(addr.is_default);
    setAddrError(null);
  }

  function resetAddressForm() {
    setEditingAddrId(null);
    setAddrLabel("Home");
    setAddrFull("");
    setAddrDefault(addresses.length === 0);
    setAddrError(null);
  }

  async function handleSaveAddress(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setAddrError(null);
    if (!addrFull.trim()) {
      setAddrError("Please enter a shipping address.");
      return;
    }
    setSavingAddr(true);
    try {
      if (editingAddrId !== null) {
        await apiFetch(`/addresses/${editingAddrId}`, {
          method: "PATCH",
          body: {
            label: addrLabel.trim() || "Home",
            full_address: addrFull.trim(),
            is_default: addrDefault,
          },
        });
        pushToast("Address updated", "success");
      } else {
        await apiFetch("/addresses", {
          method: "POST",
          body: {
            label: addrLabel.trim() || "Home",
            full_address: addrFull.trim(),
            is_default: addrDefault,
          },
        });
        pushToast("Address saved", "success");
      }
      resetAddressForm();
      setRefreshTick((t) => t + 1);
    } catch (err) {
      setAddrError(getErrorMessage(err, "Failed to save address"));
    } finally {
      setSavingAddr(false);
    }
  }

  async function handleSetDefault(id: number) {
    try {
      await apiFetch(`/addresses/${id}`, { method: "PATCH", body: { is_default: true } });
      pushToast("Default address updated", "success");
      setRefreshTick((t) => t + 1);
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to update address"), "error");
    }
  }

  async function handleConfirmDeleteAddress() {
    if (!deleteAddrTarget) return;
    setDeletingAddr(true);
    try {
      await apiFetch(`/addresses/${deleteAddrTarget.id}`, { method: "DELETE" });
      if (editingAddrId === deleteAddrTarget.id) resetAddressForm();
      setDeleteAddrTarget(null);
      pushToast("Address deleted", "info");
      setRefreshTick((t) => t + 1);
    } catch (err) {
      pushToast(getErrorMessage(err, "Failed to delete address"), "error");
    } finally {
      setDeletingAddr(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-black pb-4">
        <div>
          <p className="mb-1 inline-block border-2 border-black bg-[#ffe500] px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider">
            Account Settings
          </p>
          <h1 className="text-3xl font-black uppercase tracking-tight md:text-4xl">Profile &amp; Security</h1>
        </div>
        {user && <RoleBadge role={user.role} />}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <form onSubmit={handleSaveProfile} className="brut-card p-6">
          <h2 className="mb-4 border-b-2 border-black pb-2 text-lg font-black uppercase">Profile Details</h2>
          <div className="flex flex-col gap-4">
            {profileError && (
              <div role="alert" className="border-2 border-[#b91c1c] bg-[#fef2f2] px-3 py-2 text-xs font-bold text-[#b91c1c]">
                {profileError}
              </div>
            )}
            <div>
              <label htmlFor="acc-email" className="brut-label">Email</label>
              <input
                id="acc-email"
                type="email"
                disabled
                value={user?.email || ""}
                className="brut-input bg-[#f5f5f0] font-mono text-xs text-neutral-700"
              />
              <p className="mt-1 text-xs text-neutral-600">Email address cannot be changed.</p>
            </div>
            <div>
              <label htmlFor="acc-name" className="brut-label">Full Name</label>
              <input
                id="acc-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="brut-input"
              />
            </div>
            <button type="submit" disabled={savingProfile} className="brut-btn brut-btn-primary">
              {savingProfile ? "Saving..." : "Save Profile"}
            </button>
          </div>
        </form>

        <form onSubmit={handleChangePassword} className="brut-card p-6">
          <h2 className="mb-4 border-b-2 border-black pb-2 text-lg font-black uppercase">Change Password</h2>
          <div className="flex flex-col gap-4">
            {passwordError && (
              <div role="alert" className="border-2 border-[#b91c1c] bg-[#fef2f2] px-3 py-2 text-xs font-bold text-[#b91c1c]">
                {passwordError}
              </div>
            )}
            <div>
              <label htmlFor="pw-curr" className="brut-label">Current Password</label>
              <input
                id="pw-curr"
                type="password"
                required
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="brut-input"
              />
            </div>
            <div>
              <label htmlFor="pw-new" className="brut-label">New Password (min 8 chars)</label>
              <input
                id="pw-new"
                type="password"
                required
                minLength={8}
                maxLength={72}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="brut-input"
              />
            </div>
            <div>
              <label htmlFor="pw-confirm" className="brut-label">Confirm New Password</label>
              <input
                id="pw-confirm"
                type="password"
                required
                minLength={8}
                maxLength={72}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="brut-input"
              />
            </div>
            <button type="submit" disabled={savingPassword} className="brut-btn brut-btn-accent">
              {savingPassword ? "Updating..." : "Update Password"}
            </button>
          </div>
        </form>
      </div>

      {isBuyer && (
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <form onSubmit={handleSaveAddress} className="brut-card p-6 lg:col-span-5">
            <h2 className="mb-4 border-b-2 border-black pb-2 text-lg font-black uppercase">
              {editingAddrId !== null ? "Edit Shipping Address" : "Add Shipping Address"}
            </h2>
            <div className="flex flex-col gap-3">
              {addrError && (
                <div role="alert" className="border-2 border-[#b91c1c] bg-[#fef2f2] px-3 py-2 text-xs font-bold text-[#b91c1c]">
                  {addrError}
                </div>
              )}
              <div>
                <label htmlFor="addr-label" className="brut-label">Label</label>
                <input
                  id="addr-label"
                  type="text"
                  maxLength={60}
                  value={addrLabel}
                  onChange={(e) => setAddrLabel(e.target.value)}
                  placeholder="Home / Office"
                  className="brut-input"
                />
              </div>
              <div>
                <label htmlFor="addr-full" className="brut-label">Full Address</label>
                <textarea
                  id="addr-full"
                  rows={3}
                  required
                  maxLength={500}
                  value={addrFull}
                  onChange={(e) => setAddrFull(e.target.value)}
                  placeholder="221B Market Street, Apt 4, City, ZIP"
                  className="brut-input resize-y"
                />
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 font-mono text-xs font-bold uppercase">
                <input
                  type="checkbox"
                  checked={addrDefault}
                  onChange={(e) => setAddrDefault(e.target.checked)}
                  className="h-4 w-4 accent-black"
                />
                Set as default address
              </label>
              <div className="mt-1 flex gap-2">
                <button type="submit" disabled={savingAddr} className="brut-btn brut-btn-primary flex-1">
                  {savingAddr ? "Saving..." : editingAddrId !== null ? "Update Address" : "Save Address"}
                </button>
                {editingAddrId !== null && (
                  <button type="button" onClick={resetAddressForm} className="brut-btn brut-btn-secondary">
                    Cancel
                  </button>
                )}
              </div>
            </div>
          </form>

          <div className="brut-card lg:col-span-7">
            <div className="border-b-2 border-black bg-[#f5f5f0] px-5 py-3 font-mono text-[11px] font-bold uppercase tracking-wider">
              Saved Addresses ({addresses.length})
            </div>
            {addresses.length === 0 ? (
              <p className="p-8 text-center text-sm text-neutral-600">
                No saved addresses yet. Add one to speed up checkout.
              </p>
            ) : (
              <ul className="divide-y-2 divide-black">
                {addresses.map((addr) => (
                  <li key={addr.id} className="flex flex-wrap items-start justify-between gap-3 p-5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-black uppercase">{addr.label}</span>
                        {addr.is_default && (
                          <span className="border border-black bg-[#ffe500] px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase">
                            Default
                          </span>
                        )}
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-sm text-neutral-800">{addr.full_address}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => startEditAddress(addr)}
                        className="brut-btn brut-btn-secondary py-1 text-[11px]"
                      >
                        Edit
                      </button>
                      {!addr.is_default && (
                        <button
                          type="button"
                          onClick={() => handleSetDefault(addr.id)}
                          className="brut-btn brut-btn-secondary py-1 text-[11px]"
                        >
                          Make Default
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setDeleteAddrTarget(addr)}
                        className="brut-btn brut-btn-danger py-1 text-[11px]"
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      <ConfirmModal
        open={deleteAddrTarget !== null}
        title={`Delete "${deleteAddrTarget?.label || "Address"}"?`}
        description="This saved shipping address will be removed from your account."
        confirmLabel="Delete Address"
        danger
        busy={deletingAddr}
        onConfirm={handleConfirmDeleteAddress}
        onCancel={() => setDeleteAddrTarget(null)}
      />
    </div>
  );
}

export default function AccountPage() {
  return (
    <RoleGuard allowedRoles={["buyer", "seller", "operations", "admin"]}>
      <AccountContent />
    </RoleGuard>
  );
}
