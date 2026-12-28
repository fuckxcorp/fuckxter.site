export type FeedTab = "foryou" | "latest" | "following";
export type PostVisibility = "public" | "mutual" | "private";
export type DmPolicy = "everyone" | "mutual" | "nobody";
export type ListVisibility = "everyone" | "mutual" | "nobody";
export type NotificationType =
  "reply" | "like" | "repost" | "follow" | "system";

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
  };
}

export type AvatarFrameId =
  | "none"
  | "fxter-kinetic"
  | "cyber-prism"
  | "gold-crown"
  | "sakura-glow"
  | "abyss-pulse"
  | "glitch-scan";

export type ProfileThemeId =
  | "default"
  | "cobalt-grid"
  | "midnight-aurora"
  | "crimson-velvet"
  | "sakura-mist"
  | "cyber-matrix";

export type ProfileEffectId =
  "none" | "starfield" | "aurora-wave" | "cyber-rain" | "sakura-petals";

export type NameGradientId =
  | "none"
  | "fxter-blue"
  | "aurora-prism"
  | "sunset-gold"
  | "sakura-rose"
  | "cyber-neon"
  | "obsidian-silver";

export interface UserCosmetics {
  frame: AvatarFrameId;
  profileTheme: ProfileThemeId;
  profileEffect: ProfileEffectId;
  nameGradient?: NameGradientId;
  accentColor: string | null;
  flair: string | null;
  bgOpacity?: number;
  bgBlur?: number;
}

export interface CreatorAnalyticsDay {
  date: string;
  posts: number;
  views: number;
  interactions: number;
}

export interface CreatorAnalyticsTopPost {
  id: string;
  slug: string;
  handle: string;
  text: string;
  createdAt: string;
  views: number;
  likes: number;
  replies: number;
  reposts: number;
}

export interface CreatorAnalytics {
  days: number;
  totals: {
    posts: number;
    views: number;
    likes: number;
    replies: number;
    reposts: number;
    followers: number;
    engagementRate: number;
  };
  series: CreatorAnalyticsDay[];
  topPosts: CreatorAnalyticsTopPost[];
}

export interface VerifiedStoreConfig {
  sponsorUrl: string;
  sponsorNote: string;
}

export interface AdminRedeemCodeItem {
  code: string;
  durationDays: number;
  note: string;
  createdByHandle: string | null;
  createdAt: string;
  redeemedByHandle: string | null;
  redeemedAt: string | null;
}

export interface FeedUser {
  id: string;
  name: string;
  handle: string;
  verified?: boolean;
  avatarUrl?: string | null;
  cosmetics?: UserCosmetics | null;
}

export interface PostStats {
  replies: number;
  reposts: number;
  likes: number;
  views: number;
}

export interface PostMedia {
  id: string;
  url: string;
  alt: string;
  contentType: string;
  byteSize: number;
  hdr?: boolean;
}

export interface PostPollOption {
  text: string;
  votes: number;
}

export interface PostPoll {
  options: PostPollOption[];
  totalVotes: number;
  expiresAt: string;
  expired: boolean;
  viewerChoice: number | null;
}

export interface PostMentionInfo {
  userId: string;
  handle: string;
  name: string;
  verified?: boolean;
  nameGradient?: NameGradientId | null;
  accentColor?: string | null;
}

export interface Post {
  id: string;
  slug: string;
  sourcePostId?: string;
  repostKind?: "repost" | "quote";
  source?: Post | null;
  author: FeedUser;
  text: string;
  contentWarning?: string | null;
  mentions?: Record<string, PostMentionInfo>;
  pinned?: boolean;
  poll?: PostPoll | null;
  createdAt: string;
  visibility?: PostVisibility;
  stats: PostStats;
  media?: PostMedia[];
  viewer?: {
    liked: boolean;
    reposted: boolean;
    saved: boolean;
    followingAuthor?: boolean;
    isAuthor?: boolean;
  };
}

export interface FeedPage {
  tab: FeedTab;
  posts: Post[];
  nextCursor: string | null;
}

export interface UserPostPage {
  posts: Post[];
  nextCursor: string | null;
}

export interface LikeResult {
  id: string;
  liked: boolean;
  likes: number;
}

export interface RepostResult {
  threadId?: string | null;
  post?: Post;
  id: string;
  reposted: boolean;
  reposts: number;
}

export interface UserSummary {
  id: string;
  name: string;
  handle: string;
  verified?: boolean;
  bio: string;
  avatarUrl: string | null;
  createdAt: string;
  stats: {
    posts: number;
    followers: number;
    following: number;
  };
}

export interface SearchResult {
  query: string;
  users: UserSummary[];
  posts: Post[];
}

export interface Comment {
  id: string;
  author: FeedUser;
  text: string;
  media?: PostMedia[];
  createdAt: string;
  parent?: {
    id: string;
    handle: string;
    name: string;
    text: string;
  } | null;
  stats: {
    likes: number;
    reposts: number;
  };
  viewer: {
    liked: boolean;
    reposted: boolean;
  };
}

export interface CommentPage {
  comments: Comment[];
  total: number;
  nextCursor?: string | null;
}

export interface UserPresence {
  online: boolean;
  lastActiveAt: string | null;
}

export interface DirectMessage {
  id: string;
  body: string;
  media?: PostMedia[];
  createdAt: string;
  mine: boolean;
  read: boolean;
  readAt?: string | null;
}

export interface Conversation {
  id: string;
  other: FeedUser;
  otherPresence?: UserPresence | null;
  lastMessageAt: string;
  unread: number;
  lastMessage: { body: string; mine: boolean; createdAt: string } | null;
}

export interface MessageSuggestion extends FeedUser {
  mutual: boolean;
  hasThread: boolean;
  canDm: boolean;
}

export interface ConversationListPage {
  threads: Conversation[];
  unread: number;
  suggestions?: MessageSuggestion[];
}

export interface ConversationPage {
  user: FeedUser;
  userPresence?: UserPresence | null;
  readReceiptsEnabled?: boolean;
  nextCursor?: string | null;
  latestCursor?: string | null;
  nextAfter?: string | null;
  messages: DirectMessage[];
  unread: number;
  canSend?: boolean;
  dmPolicy?: DmPolicy;
  hint?: string | null;
}

export interface UserProfile {
  id: string;
  handle: string;
  name: string;
  verified?: boolean;
  bio: string;
  region: string;
  gender: string;
  birthday: string;
  createdAt: string;
  avatarUrl: string | null;
  headerUrl: string | null;
  profileBgUrl?: string | null;
  pinnedPostId?: string | null;
  cosmetics?: UserCosmetics | null;
  presence?: UserPresence | null;
  stats: {
    posts: number;
    followers: number;
    following: number;
  };
  viewer: {
    following: boolean;
    blocked?: boolean;
    canMessage?: boolean;
    canViewFollows?: boolean;
    canViewLikes?: boolean;
  };
  deleted?: boolean;
}

export interface AccountProfile {
  name: string;
  handle: string;
  bio: string;
  email: string;
  region: string;
  gender: string;
  birthday: string;
}

export interface Account {
  id: string;
  role?: "user" | "admin";
  verified?: boolean;
  trialActive?: boolean;
  trialEligible?: boolean;
  trialStartedAt?: string | null;
  trialEndsAt?: string | null;
  postCharLimit?: number;
  maxUploadBytes?: number;
  cosmetics?: UserCosmetics | null;
  impersonating?: {
    adminHandle: string;
    adminName: string;
  } | null;
  profile: AccountProfile;
  avatarUrl: string | null;
  headerUrl: string | null;
  profileBgUrl?: string | null;
  twoFactorEnabled: boolean;
  recoveryCodeCount: number;
  dmPolicy?: DmPolicy;
  followListVisibility?: ListVisibility;
  likesVisibility?: ListVisibility;
  onlineStatusVisibility?: ListVisibility;
  dmReadReceipts?: boolean;
  pinnedPostId?: string | null;
  createdAt: string;
}

export interface AdminOverview {
  counts: {
    users: number;
    posts: number;
    comments: number;
    media: number;
    verifiedUsers: number;
    suspendedUsers: number;
    postsLast24h: number;
    usersLast24h: number;
  };
  recentPosts: AdminPostItem[];
  recentUsers: AdminUserItem[];
}

export interface AdminUserItem {
  id: string;
  handle: string;
  name: string;
  email: string;
  role: "user" | "admin";
  verified: boolean;
  suspendedAt: string | null;
  avatarUrl: string | null;
  createdAt: string;
  stats: {
    posts: number;
    followers: number;
    sessions: number;
  };
}

export interface AdminPostItem {
  id: string;
  slug: string;
  text: string;
  visibility: PostVisibility;
  createdAt: string;
  mediaCount: number;
  coverUrl: string | null;
  coverType: string | null;
  author: {
    id: string;
    handle: string;
    name: string;
    verified: boolean;
    avatarUrl: string | null;
  };
  stats: PostStats;
}

export interface AdminCommentItem {
  id: string;
  postId: string;
  postSlug: string;
  postAuthorHandle: string;
  postExcerpt: string;
  text: string;
  mediaCount: number;
  createdAt: string;
  author: {
    id: string;
    handle: string;
    name: string;
    verified: boolean;
    avatarUrl: string | null;
  };
}

export interface AdminAnnouncementItem {
  eventKey: string;
  title: string;
  body: string;
  href: string | null;
  recipientCount: number;
  createdAt: string;
}

export interface AdminTrashPostItem {
  id: string;
  slug: string;
  text: string;
  visibility: PostVisibility;
  mediaCount: number;
  createdAt: string;
  deletedAt: string;
  author: {
    id: string;
    handle: string;
    name: string;
    avatarUrl: string | null;
  };
}

export interface AdminTrashCommentItem {
  id: string;
  postId: string;
  postSlug: string;
  postAuthorHandle: string;
  text: string;
  mediaCount: number;
  createdAt: string;
  deletedAt: string;
  author: {
    id: string;
    handle: string;
    name: string;
    avatarUrl: string | null;
  };
}

export interface AdminTrashUserItem {
  id: string;
  handle: string;
  name: string;
  email: string;
  createdAt: string;
  deletedAt: string;
  avatarUrl: string | null;
}

export interface AdminMediaItem {
  id: string;
  originalName: string;
  contentType: string;
  byteSize: number;
  refCount: number;
  isOrphan: boolean;
  createdAt: string;
  previewUrl: string;
  owner: {
    id: string;
    handle: string;
    name: string;
  };
}

export interface S3Config {
  id?: string;
  name?: string;
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  pathStyle: boolean;
  isDefault?: boolean;
  enabled?: boolean;
}

export interface StorageOption {
  id: string;
  name: string;
  bucket: string;
  isDefault: boolean;
}

export interface Notification {
  id: string;
  type: NotificationType;
  createdAt: string;
  read: boolean;
  actor: FeedUser | null;
  post: {
    id: string;
    slug: string;
    authorHandle: string;
    text: string;
  } | null;
  comment: {
    id: string;
    text: string;
  } | null;
  data: Record<string, unknown>;
}

export interface NotificationPage {
  notices: Notification[];
  nextCursor: string | null;
  unread: number;
}

export interface UnreadCounts {
  notifications: number;
  messages: number;
}

export interface PasskeyItem {
  id: string;
  name: string;
  transports: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

export interface PasskeyRegistrationOptions {
  challenge: string;
  rp: { name: string; id: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: Array<{ type: "public-key"; alg: number }>;
  timeout: number;
  attestation: "none";
  authenticatorSelection: {
    residentKey: "preferred" | "required" | "discouraged";
    requireResidentKey: boolean;
    userVerification: "preferred" | "required" | "discouraged";
  };
  excludeCredentials: Array<{
    type: "public-key";
    id: string;
    transports?: string[];
  }>;
}

export interface PasskeyAuthOptions {
  challenge: string;
  rpId: string;
  timeout: number;
  userVerification: "preferred" | "required" | "discouraged";
  allowCredentials?: Array<{
    type: "public-key";
    id: string;
    transports?: string[];
  }>;
}

export interface SessionItem {
  id: string;
  userAgent: string;
  deviceLabel: string;
  ipAddress: string | null;
  ipLocation: string | null;
  lastSeenAt: string | null;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export interface MutedWordItem {
  id: string;
  word: string;
  createdAt: string;
}

export interface LinkPreview {
  url: string;
  title: string;
  description: string;
  image: string | null;
  siteName: string;
}
