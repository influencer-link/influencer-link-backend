export type MetaTokenResponse = {
  access_token: string;
  token_type?: string;
  expires_in?: number;
};

export type MetaPage = {
  id: string;
  name: string;
  access_token?: string;
  instagram_business_account?: {
    id: string;
    username?: string;
    name?: string;
  };
};

export type InstagramAccountDetails = {
  id: string;
  username?: string;
  name?: string;
  // account_type?: string;
  followers_count?: number;
  media_count?: number;
};

export type InstagramMediaResponse = {
  data?: Array<{
    id: string;
    caption?: string;
    media_type?: string;
    media_product_type?: string;
    media_url?: string;
    thumbnail_url?: string;
    permalink?: string;
    timestamp?: string;
    like_count?: number;
    comments_count?: number;
  }>;
};

export type InstagramMediaInsightsResponse = {
  data?: Array<{
    name?: string;
    values?: Array<{ value?: number | string }>;
  }>;
};

export type FacebookPagePostsResponse = {
  data?: Array<{
    id: string;
    message?: string;
    attachments?: {
      data?: Array<{
        type?: string;
        media_type?: string;
      }>;
    };
    full_picture?: string;
    permalink_url?: string;
    created_time?: string;
    shares?: { count?: number };
    likes?: { summary?: { total_count?: number } };
    comments?: { summary?: { total_count?: number } };
  }>;
};

export type FacebookPostInsightsResponse = {
  data?: Array<{
    name?: string;
    values?: Array<{ value?: number | string }>;
  }>;
};
