export type GoogleTokenResponse = {
  access_token: string;
  token_type?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
};

export type YouTubeChannelsResponse = {
  items?: Array<{
    id: string;
    snippet?: {
      title?: string;
      description?: string;
      customUrl?: string;
      publishedAt?: string;
      country?: string;
      defaultLanguage?: string;
      thumbnails?: {
        high?: { url?: string };
        medium?: { url?: string };
        default?: { url?: string };
      };
    };
    statistics?: {
      subscriberCount?: string;
      videoCount?: string;
      viewCount?: string;
      hiddenSubscriberCount?: boolean;
    };
    brandingSettings?: {
      channel?: {
        title?: string;
        description?: string;
        country?: string;
        keywords?: string;
      };
      image?: {
        bannerExternalUrl?: string;
      };
    };
    topicDetails?: {
      topicIds?: string[];
      topicCategories?: string[];
    };
    contentDetails?: {
      relatedPlaylists?: {
        likes?: string;
        uploads?: string;
      };
    };
  }>;
};

export type YouTubePlaylistItemsResponse = {
  nextPageToken?: string;
  items?: Array<{
    snippet?: {
      title?: string;
      description?: string;
      publishedAt?: string;
      defaultLanguage?: string;
      thumbnails?: {
        high?: { url?: string };
        medium?: { url?: string };
        default?: { url?: string };
      };
    };
    contentDetails?: {
      videoId?: string;
    };
  }>;
};

export type YouTubeSearchResponse = {
  items?: Array<{
    id?: {
      videoId?: string;
    };
    snippet?: {
      title?: string;
      description?: string;
      publishedAt?: string;
      channelTitle?: string;
      thumbnails?: {
        high?: { url?: string };
        medium?: { url?: string };
        default?: { url?: string };
      };
    };
  }>;
};


export type YouTubeVideoStatsResponse = {
  items?: Array<{
    id: string;
    snippet?: {
      title?: string;
      description?: string;
      publishedAt?: string;
      categoryId?: string;
      tags?: string[];
      defaultAudioLanguage?: string;
      defaultLanguage?: string;
      liveBroadcastContent?: string;
      thumbnails?: {
        high?: { url?: string };
        medium?: { url?: string };
        default?: { url?: string };
      };
    };
    contentDetails?: {
      duration?: string;
      dimension?: string;
      definition?: string;
      caption?: string;
    };
    status?: {
      privacyStatus?: string;
      madeForKids?: boolean;
      license?: string;
    };
    topicDetails?: {
      topicCategories?: string[];
    };
    statistics?: {
      viewCount?: string;
      likeCount?: string;
      commentCount?: string;
      favoriteCount?: string;
    };
  }>;
};

export type YouTubeVideoCategoriesResponse = {
  items?: Array<{
    id: string;
    snippet?: {
      title?: string;
    };
  }>;
};


export type YouTubeAnalyticsRow = Array<string | number | null>;

export type YouTubeAnalyticsReportResponse = {
  columnHeaders?: Array<{
    name?: string;
    columnType?: string;
    dataType?: string;
  }>;
  rows?: YouTubeAnalyticsRow[];
};
