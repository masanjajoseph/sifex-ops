"use client";
import { createContext, useContext } from "react";
export interface Customer {
  id: string;
  name: string;
  code: string;
  email?: string | null;
  phone?: string | null;
  type: string;
}

interface CustomerContextType {
  customer: Customer | null;
  loading: boolean;
  logout: () => Promise<void>;
}

export const CustomerContext = createContext<CustomerContextType>({
  customer: null,
  loading: true,
  logout: async () => {},
});

export const useCustomer = () => useContext(CustomerContext);
