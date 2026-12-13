import { createClient } from "@/src/lib/supabase/server";
import { cacheAccessRead } from "@/src/modules/access-control/services/access-read-scope";
import {
  measurePerformanceStage,
  recordAuthCall,
} from "@/src/lib/performance/request-diagnostics";

import {
  SupabaseAccessRequestRepository,
  SupabaseAccessApprovalTransactionRepository,
  SupabaseCompanyMembershipRepository,
  SupabaseCompanyUserManagementRepository,
  SupabaseEffectivePermissionRepository,
  SupabasePartnerCompanyRepository,
  SupabaseRolePermissionRepository,
  SupabaseUserProfileRepository,
} from "../repositories/supabase";
import type {
  AccessApprovalService,
  AccessRequestService,
  CompanyAccessService,
  PermissionService,
  UserProfileService,
} from "../services";
import { UnauthenticatedError } from "../services";
import {
  DefaultAccessRequestService,
  DefaultAccessApprovalService,
  DefaultCompanyAccessService,
  DefaultPermissionService,
  DefaultUserProfileService,
} from "../services/implementations";
import { CompanyUserManagementService } from "../services/company-user-management.service";
import { SmtpCompanyInvitationEmailProvider } from "../services/company-invitation-email.provider";

export type AuthenticatedUser = {
  id: string;
  email: string;
  loginGeneration: string;
  registrationIntent: "agent" | "installer" | null;
  registrationLegalForm: "INDIVIDUAL" | "LEGAL_ENTITY" | null;
  preferredRegistrationLocale: "ru" | "ro" | null;
};

export const getAuthenticatedUser = cacheAccessRead(async (): Promise<AuthenticatedUser> => {
  return measurePerformanceStage("authenticated", "auth", async () => {
    const supabase = await createClient();
    recordAuthCall();
    const { data, error } = await supabase.auth.getUser();

    if (error || !data.user?.email) {
      throw new UnauthenticatedError();
    }

    return {
      id: data.user.id,
      email: data.user.email,
      loginGeneration: data.user.last_sign_in_at ?? data.user.created_at,
      registrationIntent: data.user.user_metadata?.registration_intent === "agent"
        ? "agent"
        : data.user.user_metadata?.registration_intent === "installer" ? "installer" : null,
      registrationLegalForm: data.user.user_metadata?.registration_legal_form === "LEGAL_ENTITY"
        ? "LEGAL_ENTITY"
        : data.user.user_metadata?.registration_legal_form === "INDIVIDUAL" ? "INDIVIDUAL" : null,
      preferredRegistrationLocale: data.user.user_metadata?.preferred_registration_locale === "ro"
        ? "ro"
        : data.user.user_metadata?.preferred_registration_locale === "ru" ? "ru" : null,
    };
  });
});

export async function getAuthenticatedUserId(): Promise<string> {
  const user = await getAuthenticatedUser();

  return user.id;
}

const userProfileService: UserProfileService = new DefaultUserProfileService(
  new SupabaseUserProfileRepository(),
);
const companyAccessService: CompanyAccessService = new DefaultCompanyAccessService(
  new SupabaseCompanyMembershipRepository(),
  new SupabasePartnerCompanyRepository(),
  userProfileService,
);
const permissionService: PermissionService = new DefaultPermissionService(
  new SupabaseRolePermissionRepository(),
  new SupabaseEffectivePermissionRepository(),
);

export function createUserProfileService(): UserProfileService {
  return userProfileService;
}

export function createAccessRequestService(): AccessRequestService {
  return new DefaultAccessRequestService(
    new SupabaseAccessRequestRepository(),
    createUserProfileService(),
  );
}

export function createAccessApprovalService(): AccessApprovalService {
  return new DefaultAccessApprovalService(
    new SupabaseAccessRequestRepository(),
    new SupabaseUserProfileRepository(),
    new SupabaseAccessApprovalTransactionRepository(),
  );
}

export function createCompanyAccessService(): CompanyAccessService {
  return companyAccessService;
}

export function createPermissionService(): PermissionService {
  return permissionService;
}

export function createCompanyUserManagementService(): CompanyUserManagementService {
  return new CompanyUserManagementService(
    new SupabaseCompanyUserManagementRepository(),
    createPermissionService(),
    new SmtpCompanyInvitationEmailProvider(),
  );
}
