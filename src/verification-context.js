import { createContext } from "react";

// Lets the app know where the student's ID review stands (set by AuthGate while review is pending).
// requestStatus: "none" (no ID uploaded yet) | "pending" | "rejected" | "approved"
export const VerificationContext = createContext({
  requestStatus: "approved",
  checkStatus: null,
  busy: false,
});
