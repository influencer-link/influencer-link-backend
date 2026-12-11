declare global {
  namespace Express {
    interface Request {
      auth?: {
        userId: string;
        email: string;
        role: "INFLUENCER" | "BRAND" | "ADMIN";
        brandId?: string;
        brandRole?: "OWNER" | "ADMIN" | "MEMBER";
      };
    }
  }
}

export {};
