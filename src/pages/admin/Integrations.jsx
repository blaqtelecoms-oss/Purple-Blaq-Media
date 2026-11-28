import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useCrm } from "@/lib/CrmContext";
import { canAccess } from "@/lib/crmConstants";
import { useMarketingData } from "@/components/marketing/useMarketingData";
import MarketingIntegrations from "@/components/marketing/MarketingIntegrations";
import AdminIntegrations from "@/components/admin/AdminIntegrations";

export default function Integrations() {
  const { member } = useCrm();
  const navigate = useNavigate();
  const { data, error, reload } = useMarketingData();

  useEffect(() => {
    if (member && !canAccess(member.role, "integrations")) {
      navigate("/admin", { replace: true });
    }
  }, [member, navigate]);

  if (member && !canAccess(member.role, "integrations")) {
    return <div className="crm-empty" role="alert">This account does not have access to integrations.</div>;
  }

  return (
    <>
      <div className="crm-top">
        <div>
          <h1>INTEGRATIONS</h1>
          <div className="crm-sub">Every connection in one place — marketing tools plus admin-level services.</div>
        </div>
      </div>

      {member?.role === "Admin" && (
        <div style={{ marginBottom: 26 }}>
          <AdminIntegrations />
        </div>
      )}

      {error && <p className="crm-field-err" role="alert">{error}</p>}

      {!data ? (
        <div className="crm-loading"><div className="crm-spinner" /></div>
      ) : (
        <MarketingIntegrations data={data} reload={reload} />
      )}
    </>
  );
}
