from __future__ import annotations

from typing import Final


SESSION_MODEL_COUNT: Final = 9


def register_models() -> None:
    """Import persistence models so they are attached to Base.metadata."""
    from app.alerts import models as _alert_models
    from app.alerts.immutability import register_alert_immutability
    from app.climate_catalog import models as _climate_catalog_models
    from app.daily_reports import models as _daily_report_models
    from app.daily_reports.immutability import register_daily_report_immutability
    from app.commissioning import models as _commissioning_models
    from app.equipment_discovery import models as _equipment_discovery_models
    from app.instrumentation import models as _instrumentation_models
    from app.live_dashboard import models as _live_dashboard_models
    from app.nodes import broker_models as _broker_models
    from app.nodes import models as _node_models
    from app.refrigeration import circuit_models as _refrigeration_circuit_models
    from app.refrigeration import models as _refrigeration_models
    from app.reports import models as _report_models
    from app.reports.immutability import register_report_immutability
    from app.security import local_models as _local_security_models
    from app.security import models as _security_models
    from app.sessions import models as _session_models
    from app.sessions import telemetry_attribution as _telemetry_attribution
    from app.sessions.audit_immutability import register_audit_immutability
    from app.sessions.evidence_immutability import register_session_evidence_immutability

    register_audit_immutability()
    register_session_evidence_immutability()
    register_alert_immutability()
    register_report_immutability()
    register_daily_report_immutability()
    assert len(_session_models.SESSION_STATES) == 7
    assert _telemetry_attribution.TelemetrySessionContext.__tablename__ == (
        "telemetry_session_contexts"
    )
    assert _alert_models.AlertRule.__tablename__ == "alert_rules"
    assert _alert_models.AlertInstance.__tablename__ == "alert_instances"
    assert _node_models.CentralNode.__tablename__ == "central_nodes"
    assert _node_models.CentralNodeCredential.__tablename__ == (
        "central_node_credentials"
    )
    assert _node_models.CentralNodeIngressCursor.__tablename__ == (
        "central_node_ingress_cursors"
    )
    assert _node_models.CentralNodeHealthSample.__tablename__ == (
        "central_node_health_samples"
    )
    assert _node_models.CentralNodeStatusEvent.__tablename__ == (
        "central_node_status_events"
    )
    assert _broker_models.CentralNodeBrokerCommand.__tablename__ == (
        "central_node_broker_commands"
    )
    assert _climate_catalog_models.MeasurementBus.__tablename__ == (
        "measurement_buses"
    )
    assert _climate_catalog_models.ClimateChamber.__tablename__ == (
        "climate_chambers"
    )
    assert _climate_catalog_models.MeasurementDevice.__tablename__ == (
        "measurement_devices"
    )
    assert _climate_catalog_models.MeasurementChannel.__tablename__ == (
        "measurement_channels"
    )
    assert _climate_catalog_models.PhysicalSensor.__tablename__ == (
        "physical_sensors"
    )
    assert _equipment_discovery_models.EquipmentDiscoveryScan.__tablename__ == (
        "equipment_discovery_scans"
    )
    assert _equipment_discovery_models.EquipmentDiscoveryCandidate.__tablename__ == (
        "equipment_discovery_candidates"
    )
    assert _equipment_discovery_models.EquipmentDiscoveryObservation.__tablename__ == (
        "equipment_discovery_observations"
    )
    assert _equipment_discovery_models.EquipmentNetworkAsset.__tablename__ == (
        "equipment_network_assets"
    )
    assert _instrumentation_models.Instrument.__tablename__ == "instruments"
    assert _instrumentation_models.Signal.__tablename__ == "instrument_signals"
    assert _instrumentation_models.InstrumentAcceptanceRecord.__tablename__ == (
        "instrument_acceptance_history"
    )
    assert _instrumentation_models.InstrumentCalibrationRecord.__tablename__ == (
        "instrument_calibration_history"
    )
    assert _instrumentation_models.AnalogScalingProfileRecord.__tablename__ == (
        "instrument_analog_scaling_history"
    )
    assert _instrumentation_models.SignalAcquisitionSourceRecord.__tablename__ == (
        "instrument_signal_acquisition_history"
    )
    assert _instrumentation_models.AcquisitionProfileAcceptanceRecord.__tablename__ == (
        "instrument_acquisition_profile_acceptance_history"
    )
    assert _commissioning_models.EquipmentCommissioningSession.__tablename__ == (
        "equipment_commissioning_sessions"
    )
    assert _commissioning_models.EquipmentCommissioningPreflightAttempt.__tablename__ == (
        "equipment_commissioning_preflight_attempts"
    )
    assert _commissioning_models.EquipmentCommissioningActivationAttempt.__tablename__ == (
        "equipment_commissioning_activation_attempts"
    )
    assert _live_dashboard_models.LiveDashboard.__tablename__ == (
        "live_dashboards"
    )
    assert _live_dashboard_models.LiveDashboardItem.__tablename__ == (
        "live_dashboard_items"
    )
    assert _refrigeration_models.RefrigerationEquipmentRecord.__tablename__ == (
        "refrigeration_equipment"
    )
    assert _refrigeration_models.RefrigerationControllerBinding.__tablename__ == (
        "refrigeration_controller_bindings"
    )
    assert _refrigeration_models.RefrigerationEnergyMeterBinding.__tablename__ == (
        "refrigeration_energy_meter_bindings"
    )
    assert _refrigeration_models.RefrigerationLayoutDraft.__tablename__ == (
        "refrigeration_layout_drafts"
    )
    assert _refrigeration_circuit_models.RefrigerationCircuit.__tablename__ == (
        "refrigeration_circuits"
    )
    assert (
        _refrigeration_circuit_models.RefrigerationCircuitLifecycleRecord.__tablename__
        == "refrigeration_circuit_lifecycle_history"
    )
    assert (
        _refrigeration_circuit_models.RefrigerationCircuitConfigurationRecord.__tablename__
        == "refrigeration_circuit_configuration_history"
    )
    assert (
        _refrigeration_circuit_models.RefrigerationCircuitSignalBinding.__tablename__
        == "refrigeration_circuit_signal_bindings"
    )
    assert (
        _refrigeration_circuit_models.RefrigerationCalculationPolicyRecord.__tablename__
        == "refrigeration_calculation_policies"
    )
    assert _report_models.TestReportVersion.__tablename__ == "test_report_versions"
    assert _report_models.TestReportArtifact.__tablename__ == "test_report_artifacts"
    assert _report_models.TestReportRender.__tablename__ == "test_report_renders"
    assert _report_models.TestReportApprovalEvent.__tablename__ == (
        "test_report_approval_events"
    )
    assert _daily_report_models.RefrigerationDailyReportProfile.__tablename__ == (
        "refrigeration_daily_report_profiles"
    )
    assert _daily_report_models.RefrigerationDailyReportSnapshot.__tablename__ == (
        "refrigeration_daily_report_snapshots"
    )
    assert _security_models.SecurityAuditEvent.__tablename__ == "security_audit_events"
    assert _security_models.SecurityMembershipPermission.__tablename__ == (
        "security_membership_permissions"
    )
    assert _local_security_models.SecurityLocalAccount.__tablename__ == (
        "security_local_accounts"
    )
    assert _local_security_models.SecurityLocalSession.__tablename__ == (
        "security_local_sessions"
    )
    assert _local_security_models.SecurityTrustedDevice.__tablename__ == (
        "security_trusted_devices"
    )
