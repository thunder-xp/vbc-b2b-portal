import type {
  UserProfileRepository,
} from "../../repositories";
import { canonicalMoldovaE164 } from "@/src/modules/final-customer-auth/auth-phone";
import { cacheAccessRead } from "@/src/modules/access-control/services/access-read-scope";
import {
  RepositoryProfileCreationError,
  RepositoryOperationNotAvailableError,
  RepositoryUnexpectedError,
} from "../../repositories";
import { UserStatus, type UserProfile } from "../../types";
import type {
  CreateProfileAfterSignupInput,
  UpdateOwnProfileInput,
  UserProfileService,
} from "../user-profile.service";
import {
  AccessControlError,
  ForbiddenError,
  InvalidStateError,
  NotFoundError,
  OperationNotAvailableError,
  ProfileCreationError,
} from "../errors";

export class DefaultUserProfileService implements UserProfileService {
  constructor(private readonly userProfileRepository: UserProfileRepository) {}

  private readonly findCurrentProfile = cacheAccessRead(async (userId: string) => {
    try {
      return await this.userProfileRepository.findById(userId);
    } catch (error) {
      throw this.mapRepositoryError(error);
    }
  });

  async getCurrentProfile(userId: string): Promise<UserProfile | null> {
    return this.findCurrentProfile(userId);
  }

  async ensureProfileAfterAuthentication(
    input: Pick<CreateProfileAfterSignupInput, "userId" | "email" | "correlationId">,
  ): Promise<UserProfile> {
    return this.createProfileAfterSignup(input);
  }

  async createProfileAfterSignup(
    input: CreateProfileAfterSignupInput,
  ) {
    let phone: string | null;
    try {
      phone = canonicalProfilePhone(input.phone);
    } catch {
      throw new ProfileCreationError("INVALID_PHONE", input.correlationId);
    }

    try {
      return await this.userProfileRepository.create({
        id: input.userId,
        email: input.email,
        fullName: input.fullName,
        phone,
        correlationId: input.correlationId,
      });
    } catch (error) {
      if (error instanceof RepositoryProfileCreationError) {
        throw new ProfileCreationError(error.code, error.correlationId);
      }
      if (error instanceof RepositoryUnexpectedError) {
        throw new ProfileCreationError("TEMPORARY_SERVER_ERROR", input.correlationId);
      }
      throw this.mapRepositoryError(error);
    }
  }

  async updateOwnProfile(
    userId: string,
    input: UpdateOwnProfileInput,
  ): Promise<UserProfile> {
    try {
      return await this.userProfileRepository.updateOwnSafeFields(userId, {
        fullName: input.fullName,
        phone: input.phone === undefined ? undefined : canonicalProfilePhone(input.phone),
        preferredLocale: input.preferredLocale,
      });
    } catch (error) {
      throw this.mapRepositoryError(error);
    }
  }

  async ensureActiveUser(userId: string): Promise<UserProfile> {
    const profile = await this.getCurrentProfile(userId);

    if (!profile) {
      throw new NotFoundError("User profile was not found.");
    }

    if (
      profile.status === UserStatus.Suspended ||
      profile.status === UserStatus.Revoked ||
      profile.status === UserStatus.Rejected
    ) {
      throw new ForbiddenError("User profile is not allowed to access portal.");
    }

    if (profile.status !== UserStatus.Active) {
      throw new InvalidStateError("User profile is not active.");
    }

    return profile;
  }

  private mapRepositoryError(error: unknown): AccessControlError {
    if (error instanceof RepositoryOperationNotAvailableError) {
      return new OperationNotAvailableError(error.message);
    }

    if (error instanceof RepositoryUnexpectedError) {
      return new AccessControlError();
    }

    if (error instanceof AccessControlError) {
      return error;
    }

    return new AccessControlError();
  }
}

function canonicalProfilePhone(phone: string | null | undefined) {
  if (phone == null || phone.trim() === "") return null;
  const canonical = canonicalMoldovaE164(phone);
  if (!canonical) throw new InvalidStateError("Phone must be a valid Moldova number.");
  return canonical;
}
